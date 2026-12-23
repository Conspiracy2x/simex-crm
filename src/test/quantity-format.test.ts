import { describe, expect, it } from "vitest";
import { formatQuantity } from "@/lib/quantity-format";

describe("formatQuantity", () => {
  it.each([
    ["400.000000", "Piece", "400 Pieces"],
    ["1.000000", "pieces", "1 Piece"],
    ["25.500000", "Meter", "25.5 Meters"],
    ["12.750000", "MT", "12.75 MT"],
    ["0.000001", "kg", "0.000001 kg"],
    ["1.000000", "m³", "1 m³"],
    ["1.000000", "metres", "1 Metre"],
    ["1.250001", "Box", "1.250001 Boxes"],
    ["0.000000", "Set", "0 Sets"],
    ["2500.125000", "kg", "2,500.125 kg"],
    ["9007199254740993.123456", "MT", "9,00,71,99,25,47,40,993.123456 MT"],
    ["2.000000", "Custom SKU", "2 Custom SKU"],
  ])("renders %s %s as %s", (quantity, unit, expected) => {
    expect(formatQuantity(quantity, unit)).toBe(expected);
  });

  it("handles a missing quantity or unit and normalizes signed zero", () => {
    expect(formatQuantity(undefined, "Piece")).toBe("—");
    expect(formatQuantity("invalid", "Piece")).toBe("—");
    expect(formatQuantity("10.500000")).toBe("10.5");
    expect(formatQuantity("-0.000000", "kg")).toBe("0 kg");
  });
});
