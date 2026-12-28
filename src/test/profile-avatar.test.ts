import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  avatarAccessFailure,
  profileAvatarOptions,
  visibleProfileAvatar,
} from "@/hooks/use-profile-avatar";

const { download } = vi.hoisted(() => ({ download: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { storage: { from: () => ({ download }) } },
}));

describe("private profile pictures", () => {
  let client: QueryClient;
  let corrupt = false;
  beforeEach(() => {
    corrupt = false;
    client = new QueryClient();
    download.mockReset();
    download.mockResolvedValue({ data: new Blob(["photo"], { type: "image/png" }), error: null });
    vi.stubGlobal(
      "Image",
      class {
        onload?: () => void;
        onerror?: () => void;
        set src(_value: string) {
          queueMicrotask(() => (corrupt ? this.onerror?.() : this.onload?.()));
        }
      },
    );
  });
  afterEach(() => {
    client.clear();
    vi.unstubAllGlobals();
  });

  it("reuses image bytes without a component-owned revocable URL", async () => {
    const options = profileAvatarOptions("viewer", "manager/photo.png");
    const first = await client.fetchQuery(options);
    expect(first).toMatch(/^data:image\/png;base64,/);
    expect(await client.fetchQuery(options)).toBe(first);
    expect(download).toHaveBeenCalledTimes(1);
    await client.fetchQuery(profileAvatarOptions("another-viewer", "manager/photo.png"));
    await client.fetchQuery(profileAvatarOptions("viewer", "manager/new.png"));
    expect(download).toHaveBeenCalledTimes(3);
  });

  it("does not replace an existing image on temporary failure or use a legacy URL after denial", async () => {
    const options = profileAvatarOptions("viewer", "manager/photo.png");
    const data = await client.fetchQuery(options);
    expect(
      visibleProfileAvatar("manager/photo.png", "old", { data, error: new Error("offline") }),
    ).toBe(data);
    expect(
      visibleProfileAvatar("manager/photo.png", "old", { data, error: { statusCode: "403" } }),
    ).toBeUndefined();
    expect(visibleProfileAvatar("manager/photo.png", "old")).toBeUndefined();
    expect(visibleProfileAvatar(null, "legacy")).toBe("legacy");
    expect(avatarAccessFailure({ status: 404 })).toBe(true);
    expect(avatarAccessFailure({ status: 500 })).toBe(false);
  });

  it("clears previously cached bytes on access denial", async () => {
    const options = { ...profileAvatarOptions("viewer", "manager/photo.png"), staleTime: 0 };
    await client.fetchQuery(options);
    download.mockResolvedValueOnce({ data: null, error: { statusCode: "403" } });
    expect(await client.fetchQuery(options)).toBeNull();
    expect(client.getQueryData(options.queryKey)).toBeNull();
  });

  it("rejects corrupt bytes and can recover on a subsequent download", async () => {
    const options = { ...profileAvatarOptions("viewer", "manager/photo.png"), retry: false };
    corrupt = true;
    await expect(client.fetchQuery(options)).rejects.toThrow("Could not load profile picture");
    expect(client.getQueryData(options.queryKey)).toBeUndefined();
    corrupt = false;
    await expect(client.fetchQuery(options)).resolves.toMatch(/^data:image\/png;base64,/);
  });
});
