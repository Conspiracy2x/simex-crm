import { describe, it, expect } from "vitest";
import { formatMoney } from "@/lib/crm";
describe("formatMoney (Lakh/Crore)", () => {
  it.each([
    [0, "৳0"],
    [1914000, "৳19.14 Lakh"],
    [3225465, "৳32.25 Lakh"],
    [9950000, "৳99.5 Lakh"],
    [-52000000, "−৳5.2 Cr"],
    [100000, "৳1 Lakh"],
    [500000, "৳5 Lakh"],
    [1000000, "৳10 Lakh"],
    [10000000, "৳1 Cr"],
    [60000000, "৳6 Cr"],
    [150000000, "৳15 Cr"],
    [150000, "৳1.5 Lakh"],
    [25000, "৳25,000"],
  ])("%d → %s", (v, out) => expect(formatMoney(v)).toBe(out));
  it("dash when empty", () => expect(formatMoney(null)).toBe("—"));
});
