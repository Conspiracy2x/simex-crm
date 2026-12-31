import { supabase } from "@/integrations/supabase/client";
import { crmRpc } from "./customer-workflows";
import type { PendingSalesOrderDocument, SalesOrderDocument, SalesRecord } from "./sales-records";

export const salesOrderAccept = ".pdf,.jpg,.jpeg,.png";
export const salesOrderMaxBytes = 20 * 1024 * 1024;
export const salesOrderBucket = () => supabase.storage.from("crm-sales-documents");

export async function inspectSalesOrder(file: File) {
  const extension = file.name.split(".").pop()?.toLowerCase();
  const mime =
    extension === "pdf"
      ? "application/pdf"
      : extension === "png"
        ? "image/png"
        : extension === "jpg" || extension === "jpeg"
          ? "image/jpeg"
          : null;
  if (
    !mime ||
    (file.type && file.type !== mime) ||
    !file.size ||
    file.size > salesOrderMaxBytes ||
    file.name.length > 255 ||
    [...file.name].some(
      (char) =>
        char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 || char === "/" || char === "\\",
    )
  ) {
    throw new Error("Select a PDF, JPG, JPEG or PNG document up to 20 MB.");
  }
  const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const prefix =
    mime === "application/pdf"
      ? [37, 80, 68, 70, 45]
      : mime === "image/png"
        ? [137, 80, 78, 71, 13, 10, 26, 10]
        : [255, 216, 255];
  if (!prefix.every((value, index) => bytes[index] === value))
    throw new Error("The document contents do not match the selected file type.");
  return { name: file.name, mime, size: file.size };
}

export function hasSalesOrder(record: SalesRecord) {
  return (
    !!record.sales_order_number?.trim() &&
    !!record.sales_order_document &&
    !record.sales_order_pending
  );
}
export function canEditSalesOrder(record: SalesRecord, actor: string | null) {
  if (record.source !== "sale") return false;
  return (
    (["draft", "returned"].includes(record.status) &&
      !record.has_delivery_history &&
      record.can_contribute &&
      (record.recorded_by === actor || record.can_approve)) ||
    (["submitted", "confirmed"].includes(record.status) &&
      !record.sales_order_document &&
      record.can_approve)
  );
}

export async function readSale(id: string) {
  const result = await crmRpc<{ rows: SalesRecord[] }>("crm_sales_feed", { _filters: { id } });
  const record = result.rows[0];
  if (!record) throw new Error("Sale is no longer available.");
  return record;
}
export async function discardPendingOrder(record: SalesRecord) {
  const pending = record.sales_order_pending;
  if (!pending) return;
  const result = await salesOrderBucket().remove([pending.path]);
  if (result.error) throw result.error;
  await crmRpc("crm_discard_sales_order_upload", { _sale: record.id, _path: pending.path });
}
export async function finishPendingOrder(record: SalesRecord) {
  if (!record.sales_order_pending) return;
  await crmRpc("crm_finish_sales_order", {
    _sale: record.id,
    _path: record.sales_order_pending.path,
  });
}

// Reserve against a saved record first; retries may finish an existing upload or
// clean it up through Storage. Never remove an already-committed document.
export async function saveSalesOrder(
  record: SalesRecord,
  reference: string,
  file: File | null,
  stage: (value: string) => void,
) {
  const number = reference.trim();
  if (number.length > 200) throw new Error("Sales order number must be 200 characters or fewer.");
  if (file) {
    if (!number) throw new Error("Enter a sales order number.");
    const metadata = await inspectSalesOrder(file);
    if (record.sales_order_pending) {
      stage("Discarding previous incomplete upload…");
      await discardPendingOrder(record);
      record = await readSale(record.id);
    }
    stage("Preparing private upload…");
    const pending = await crmRpc<PendingSalesOrderDocument>("crm_prepare_sales_order", {
      _sale: record.id,
      _reference: number,
      _expected: record.updated_at,
      _file: metadata,
    });
    stage("Uploading sales order document…");
    const result = await salesOrderBucket().upload(pending.path, file, {
      contentType: metadata.mime,
      upsert: false,
    });
    if (result.error) {
      // A failed response can follow a successful upload; check the reserved object
      // via the RPC instead of deleting anything that might have committed.
      try {
        await crmRpc("crm_finish_sales_order", { _sale: record.id, _path: pending.path });
        return;
      } catch {
        throw new Error(
          "Upload could not be verified. The sale and pending upload are saved; retry with the file or discard the pending upload.",
        );
      }
    }
    stage("Verifying uploaded document…");
    await crmRpc("crm_finish_sales_order", { _sale: record.id, _path: pending.path });
  } else if (record.sales_order_pending) {
    if (number !== record.sales_order_pending.reference)
      throw new Error("Finish or discard the pending upload before changing its number.");
    stage("Verifying pending document…");
    await finishPendingOrder(record);
  } else if ((record.sales_order_number ?? "") !== number) {
    await crmRpc("crm_prepare_sales_order", {
      _sale: record.id,
      _reference: number,
      _expected: record.updated_at,
      _file: null,
    });
  }
}
export async function downloadSalesOrder(document: SalesOrderDocument) {
  const result = await salesOrderBucket().download(document.path);
  if (result.error) throw result.error;
  return result.data;
}
