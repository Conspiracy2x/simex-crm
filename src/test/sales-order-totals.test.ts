import { describe, expect, it } from "vitest";
import { previewSalesLine } from "@/lib/sales-order-totals";

describe("sales order previews", () => {
  it("rounds the gross line to BDT cents before deducting the discount", () => {
    expect(previewSalesLine("1", "10.005", ".25").total).toBe(976n);
    expect(previewSalesLine("0.000001", "5000", "").total).toBe(1n);
    expect(previewSalesLine("0.000001", "4999.9999", "").total).toBe(0n);
  });

  it("keeps valid zero-value lines and rejects incomplete or invalid amounts", () => {
    expect(previewSalesLine("2.5", "0", "").total).toBe(0n);
    expect(previewSalesLine("2.5", "", "").total).toBeNull();
    expect(previewSalesLine("0", "100", "").total).toBeNull();
    expect(previewSalesLine("0.0000001", "100", "").total).toBeNull();
    expect(previewSalesLine("1", "2", "2.01")).toEqual({ total: null, discountInvalid: true });
  });

  it("calculates large valid lines without floating point precision loss", () => {
    const line = previewSalesLine("999999999999.9999", "999999999999.9999", "0.01");
    expect(line.total).toBeNull();
    expect(previewSalesLine("9999999999.9999", "100", "").total).toBe(99_999_999_999_999n);
  });
});
