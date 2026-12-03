import { describe, expect, it } from "vitest";
import { withSearchPrivacy } from "@/lib/search-privacy";

describe("Internal CRM search privacy", () => {
  it.each([200, 302, 404, 500])("excludes status %s responses from indexing", async (status) => {
    const response = withSearchPrivacy(
      new Response("CRM", { status, headers: { "Content-Type": "text/plain", Location: "/auth" } }),
    );
    expect(response.headers.get("X-Robots-Tag")).toBe(
      "noindex, nofollow, noarchive, nosnippet, noimageindex",
    );
    expect(response.status).toBe(status);
    expect(response.headers.get("Location")).toBe("/auth");
    expect(await response.text()).toBe("CRM");
  });
});
