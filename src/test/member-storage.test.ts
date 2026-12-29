// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { preserveMemberFile, type PreservedFile } from "@/lib/member-storage.server";
import type { SupabaseClient } from "@supabase/supabase-js";
const org = "10000000-0000-4000-8000-000000000001";
const lead = "10000000-0000-4000-8000-000000000002";
const file: PreservedFile = {
  id: "10000000-0000-4000-8000-000000000003",
  bucket: "lead-assets",
  source: org + "/" + lead + "/10000000-0000-4000-8000-000000000004",
  destination: org + "/" + lead + "/10000000-0000-4000-8000-000000000005",
  state: "pending",
};
function fixture() {
  const original = new Blob(["protected contents"], { type: "application/pdf" });
  const files = new Map([[file.source, original]]);
  let state = "pending";
  const copy = vi.fn(async (source: string, destination: string) => {
    files.set(destination, files.get(source)!);
    return { error: null };
  });
  const remove = vi.fn(async (paths: string[]) => {
    for (const p of paths) files.delete(p);
    return { error: null };
  });
  const download = vi.fn(async (path: string) => ({
    data: files.get(path),
    error: files.has(path) ? null : new Error("missing"),
  }));
  const db = { storage: { from: () => ({ copy, download, remove }) } } as unknown as Pick<
    SupabaseClient,
    "storage"
  >;
  const step = vi.fn(async (_id: string, action: "check" | "switch" | "removed") => {
    if (action === "switch") {
      expect(files.has(file.source)).toBe(true);
      expect(files.has(file.destination)).toBe(true);
      state = "switched";
    }
    if (action === "removed") {
      expect(files.has(file.source)).toBe(false);
      expect(files.get(file.destination)).toBe(original);
      state = "removed";
    }
    return state;
  });
  return { files, db, step, copy, remove, original };
}
describe("retirement Storage preservation", () => {
  it("copies exact bytes before switching references and removes only the old object", async () => {
    const f = fixture();
    await preserveMemberFile(f.db, org, file, f.step);
    expect(f.files.get(file.destination)).toBe(f.original);
    expect(f.files.has(file.source)).toBe(false);
    expect(f.remove).toHaveBeenCalledWith([file.source]);
    await preserveMemberFile(f.db, org, file, f.step);
    expect(f.copy).toHaveBeenCalledTimes(1);
    expect(f.remove).toHaveBeenCalledTimes(1);
  });
  it("keeps the original if the copy is corrupt", async () => {
    const f = fixture();
    f.copy.mockImplementationOnce(async () => {
      f.files.set(file.destination, new Blob(["wrong"], { type: "application/pdf" }));
      return { error: null };
    });
    await expect(preserveMemberFile(f.db, org, file, f.step)).rejects.toThrow(
      "verification failed",
    );
    expect(f.files.has(file.source)).toBe(true);
    expect(f.remove).not.toHaveBeenCalled();
  });
  it("resumes after a failed source removal without copying again", async () => {
    const f = fixture();
    f.remove.mockRejectedValueOnce(new Error("network"));
    await expect(preserveMemberFile(f.db, org, file, f.step)).rejects.toThrow("network");
    expect(f.files.has(file.source)).toBe(true);
    await preserveMemberFile(f.db, org, file, f.step);
    expect(f.copy).toHaveBeenCalledTimes(1);
    expect(f.files.get(file.destination)).toBe(f.original);
  });
  it("rejects cross-organization or unsupported bucket paths before accessing storage", async () => {
    const f = fixture();
    await expect(
      preserveMemberFile(f.db, org, { ...file, destination: "another/path" }, f.step),
    ).rejects.toThrow("Invalid");
    expect(f.copy).not.toHaveBeenCalled();
  });
});
