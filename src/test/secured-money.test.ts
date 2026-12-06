import { describe, expect, it } from "vitest";
import { bdtMinorUnits, formatSecuredBdt, securedMoney } from "@/lib/secured-money";

describe("secured business value formatting", () => {
  it("preserves exact minor units beyond floating point precision", () => {
    expect(bdtMinorUnits("1000000000000000.01")).toBe(100000000000000001n);
    expect(securedMoney("1000000000000000.01")).toMatch(/\.01$/);
  });

  it("uses South Asian grouping on BDT totals", () => {
    expect(securedMoney("24500000.00")).toBe("৳ 2,45,00,000");
    expect(formatSecuredBdt(-1205n)).toBe("−৳ 12.05");
  });

  it("rejects invalid monetary formats", () => {
    expect(bdtMinorUnits("1.234")).toBeNull();
    expect(bdtMinorUnits("NaN")).toBeNull();
    expect(securedMoney(null)).toBe("—");
  });
});
