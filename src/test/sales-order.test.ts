import { describe, expect, it } from "vitest";
import { canEditSalesOrder, hasSalesOrder, inspectSalesOrder } from "@/lib/sales-order";
import type { SalesRecord } from "@/lib/sales-records";

const record = (fields: Partial<SalesRecord> = {}) =>
  ({
    source: "sale",
    status: "draft",
    recorded_by: "employee",
    can_contribute: true,
    can_approve: false,
    has_delivery_history: false,
    ...fields,
  }) as SalesRecord;
const document = {
  path: "private/path",
  name: "Order.pdf",
  mime: "application/pdf",
  size: 5,
  uploaded_by: "employee",
};
describe("mandatory sales order", () => {
  it("requires number, finalized document and no pending upload", () => {
    expect(hasSalesOrder(record())).toBe(false);
    expect(hasSalesOrder(record({ sales_order_number: " ", sales_order_document: document }))).toBe(
      false,
    );
    expect(
      hasSalesOrder(record({ sales_order_number: "SO-1", sales_order_document: document })),
    ).toBe(true);
    expect(
      hasSalesOrder(
        record({
          sales_order_number: "SO-1",
          sales_order_document: document,
          sales_order_pending: { ...document, reference: "SO-2" },
        }),
      ),
    ).toBe(false);
  });
  it("keeps owner, scoped approver, legacy backfill and correction permissions separate", () => {
    expect(canEditSalesOrder(record(), "employee")).toBe(true);
    expect(canEditSalesOrder(record(), "other")).toBe(false);
    expect(canEditSalesOrder(record({ can_contribute: false }), "employee")).toBe(false);
    expect(canEditSalesOrder(record({ status: "confirmed", can_approve: true }), "manager")).toBe(
      true,
    );
    expect(
      canEditSalesOrder(
        record({ status: "confirmed", can_approve: true, sales_order_document: document }),
        "manager",
      ),
    ).toBe(false);
    expect(canEditSalesOrder(record({ source: "historical" }), "employee")).toBe(false);
  });
  it("checks extensions, declared MIME and actual file header", async () => {
    expect(
      await inspectSalesOrder(new File(["%PDF-1.7"], "Order.pdf", { type: "application/pdf" })),
    ).toMatchObject({ mime: "application/pdf" });
    expect(
      await inspectSalesOrder(
        new File([new Uint8Array([255, 216, 255, 0])], "Order.jpeg", { type: "image/jpeg" }),
      ),
    ).toMatchObject({ mime: "image/jpeg" });
    expect(
      await inspectSalesOrder(
        new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], "Order.png", {
          type: "image/png",
        }),
      ),
    ).toMatchObject({ mime: "image/png" });
    await expect(
      inspectSalesOrder(new File(["<html>"], "Order.pdf", { type: "application/pdf" })),
    ).rejects.toThrow(/contents/);
    await expect(
      inspectSalesOrder(new File(["%PDF"], "Order.html", { type: "text/html" })),
    ).rejects.toThrow(/Select/);
  });
});
