import { describe, it, expect } from "vitest";
import { formatMoney } from "@/lib/crm";
describe("formatMoney", () => {
  it("shows BDT", () => expect(formatMoney(150000)).toBe("৳1,50,000"));
  it("dash when empty", () => expect(formatMoney(null)).toBe("—"));
});
