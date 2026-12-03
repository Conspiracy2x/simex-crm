import { describe, it, expect } from "vitest";
import { formatMoney } from "@/lib/crm";
describe("formatMoney (Lakh/Crore)", () => {
  it.each([
    [100000, "৳1 Lakh"],
    [500000, "৳5 Lakh"],
    [1000000, "৳10 Lakh"],
    [10000000, "৳1 Crore"],
    [60000000, "৳6 Crore"],
    [150000000, "৳15 Crore"],
    [150000, "৳1.5 Lakh"],
    [25000, "৳25,000"],
  ])("%d → %s", (v, out) => expect(formatMoney(v)).toBe(out));
  it("dash when empty", () => expect(formatMoney(null)).toBe("—"));
});
