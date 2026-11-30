import { describe, it, expect } from "vitest";
import { validateUpload, SHARE_SECONDS, localDay, workingDuration } from "@/lib/feature-data";
import { DEFAULT_MAP_LAYERS, isMemberLayerVisible } from "@/lib/map-layer-rules";
import { isAdminRole, ROLES } from "@/lib/crm";
describe("CRM enhancement rules", () => {
  it("Developer keeps the former highest-role access", () => {
    expect(isAdminRole("developer")).toBe(true);
    expect(ROLES.map((r) => r.value)).toEqual(["developer", "admin", "manager", "employee"]);
    expect(isAdminRole("employee")).toBe(false);
  });
  it("additional map layers are hidden by default", () => {
    expect(DEFAULT_MAP_LAYERS).toEqual({
      leads: true,
      territories: true,
      employees: false,
      managers: false,
      tasks: false,
      siteVisits: false,
      activities: false,
    });
  });
  it("manager and employee layers are independent and combinable", () => {
    expect(isMemberLayerVisible("manager", { ...DEFAULT_MAP_LAYERS, employees: true })).toBe(false);
    expect(isMemberLayerVisible("employee", { ...DEFAULT_MAP_LAYERS, managers: true })).toBe(false);
    expect(
      isMemberLayerVisible("manager", { ...DEFAULT_MAP_LAYERS, employees: true, managers: true }),
    ).toBe(true);
    expect(
      isMemberLayerVisible("employee", { ...DEFAULT_MAP_LAYERS, employees: true, managers: true }),
    ).toBe(true);
  });
  it("attendance dates use the organization timezone", () => {
    expect(localDay("2026-11-29T19:00:00Z", "Asia/Dhaka")).toBe("2026-11-30");
  });
  it("attendance duration uses original exact timestamps", () => {
    expect(workingDuration("2026-11-30T03:00:00Z", "2026-11-30T11:30:00Z")).toBe("8h 30m");
  });
  it("external file links expire in 15 minutes", () => {
    expect(SHARE_SECONDS).toBe(900);
  });
  it("files accept documented types and reject executable content types", () => {
    expect(() =>
      validateUpload(new File(["hello"], "client.txt", { type: "text/plain" })),
    ).not.toThrow();
    expect(() => validateUpload(new File(["x"], "unsafe.html", { type: "text/html" }))).toThrow();
  });
  it("pictures accept only safe raster image types", () => {
    expect(() =>
      validateUpload(new File(["x"], "site.webp", { type: "image/webp" }), true),
    ).not.toThrow();
    expect(() =>
      validateUpload(new File(["x"], "site.svg", { type: "image/svg+xml" }), true),
    ).toThrow();
  });
  it("lead uploads enforce a 20 MB limit", () => {
    expect(() =>
      validateUpload(
        new File([new Uint8Array(20971521)], "client.pdf", { type: "application/pdf" }),
      ),
    ).toThrow();
  });
  it("profile pictures enforce a 5 MB limit", () => {
    expect(() =>
      validateUpload(
        new File([new Uint8Array(5242881)], "avatar.png", { type: "image/png" }),
        true,
        true,
      ),
    ).toThrow();
  });
});
