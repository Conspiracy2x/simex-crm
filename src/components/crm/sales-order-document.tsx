import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { FileText, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fileSize } from "@/lib/lead-documents";
import { dhakaTime } from "@/lib/customer-workflows";
import { personName, usePeopleMap } from "@/hooks/use-directory";
import {
  discardPendingOrder,
  downloadSalesOrder,
  inspectSalesOrder,
  salesOrderAccept,
  saveSalesOrder,
} from "@/lib/sales-order";
import type { SalesOrderDocument, SalesRecord } from "@/lib/sales-records";
import { AssetPreview } from "./asset-preview";
import { FormField } from "./customer-workspace";

function OrderPreview({ file, document }: { file?: File; document?: SalesOrderDocument }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    let objectUrl = "";
    void (file ? Promise.resolve(file) : downloadSalesOrder(document!))
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (active) setError("Could not open document.");
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [file, document]);
  const mime =
    document?.mime ||
    file?.type ||
    (file?.name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "image/jpeg");
  return (
    <div className="max-h-80 min-w-0 overflow-auto rounded-md border bg-muted/30 p-2">
      {error ? (
        <p role="alert">{error}</p>
      ) : url ? (
        <AssetPreview url={url} name={file?.name ?? document!.name} mime={mime} />
      ) : (
        <p>Loading preview…</p>
      )}
    </div>
  );
}

export function SalesOrderFields({
  reference,
  setReference,
  file,
  setFile,
  record,
  disabled,
}: {
  reference: string;
  setReference: (v: string) => void;
  file: File | null;
  setFile: (v: File | null) => void;
  record?: SalesRecord | undefined;
  disabled: boolean;
}) {
  const [preview, setPreview] = useState(false);
  const [message, setMessage] = useState("");
  const [checking, setChecking] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const existing = record?.sales_order_document;
  const pending = record?.sales_order_pending;
  return (
    <fieldset disabled={disabled} className="grid min-w-0 gap-3 rounded-md border p-3">
      <legend className="px-1 text-sm font-medium">Sales Order</legend>
      <p className="text-xs text-muted-foreground">
        Number and document are required to submit or approve a sale. Drafts may be saved without
        them.
      </p>
      <FormField label="Sales Order Number">
        <Input
          value={reference}
          maxLength={200}
          onChange={(e) => setReference(e.target.value)}
          placeholder="Enter sales order number"
        />
      </FormField>
      <div className="grid min-w-0 gap-2">
        <p className="text-sm font-medium">Sales Order Document</p>
        {file ? (
          <p className="break-all text-sm">
            {file.name} · {fileSize(file.size)}
          </p>
        ) : existing ? (
          <p className="break-all text-sm">
            {existing.name} · {fileSize(existing.size)}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">No document selected.</p>
        )}
        {pending && (
          <p className="break-words text-xs text-muted-foreground">
            Pending upload: {pending.name}. Select the file again to retry or save to verify the
            existing upload.
          </p>
        )}
        <input
          ref={picker}
          type="file"
          accept={salesOrderAccept}
          aria-label="Sales Order Document"
          className="sr-only"
          onChange={async (e) => {
            const next = e.target.files?.[0];
            e.target.value = "";
            if (!next) return;
            setChecking(true);
            setMessage("");
            try {
              await inspectSalesOrder(next);
              setFile(next);
              setPreview(false);
            } catch (error) {
              setMessage((error as Error).message);
            } finally {
              setChecking(false);
            }
          }}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || checking}
            onClick={() => picker.current?.click()}
          >
            <Upload className="size-4" />
            {file || existing ? "Replace selected document" : "Select document"}
          </Button>
          {file && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setFile(null);
                setPreview(false);
              }}
            >
              Remove selection
            </Button>
          )}
          {(file || existing) && (
            <Button type="button" variant="ghost" size="sm" onClick={() => setPreview(!preview)}>
              {preview ? "Hide preview" : "Preview"}
            </Button>
          )}
        </div>
        {checking && (
          <p role="status" className="text-xs">
            Checking document…
          </p>
        )}
        {message && (
          <p role="alert" className="text-sm text-destructive">
            {message}
          </p>
        )}
        {preview && (file || existing) && (
          <OrderPreview
            key={file ? file.name + file.lastModified : existing!.path}
            {...(file ? { file } : { document: existing! })}
          />
        )}
        <p className="text-xs text-muted-foreground">PDF, JPG, JPEG or PNG · Up to 20 MB</p>
      </div>
    </fieldset>
  );
}

export function SalesOrderSection({
  record,
  editable,
}: {
  record: SalesRecord;
  editable: boolean;
}) {
  const people = usePeopleMap();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [reference, setReference] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState(false);
  const [stage, setStage] = useState("");
  const [error, setError] = useState("");
  const lock = useRef(false);
  const doc = record.sales_order_document;
  async function execute(discard = false) {
    if (lock.current) return;
    if (!discard && (!reference.trim() || (!file && !doc && !record.sales_order_pending))) {
      setError("Enter a sales order number and select a document.");
      return;
    }
    lock.current = true;
    setError("");
    setStage(discard ? "Discarding pending upload…" : "Saving sales order…");
    try {
      if (discard) await discardPendingOrder(record);
      else await saveSalesOrder(record, reference, file, setStage);
      setEditing(false);
      setFile(null);
      toast.success(discard ? "Pending upload discarded" : "Sales order saved");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      await qc.invalidateQueries({ queryKey: ["crm-sales"] });
      lock.current = false;
      setStage("");
    }
  }
  async function download() {
    try {
      const blob = await downloadSalesOrder(doc!);
      const url = URL.createObjectURL(blob);
      const link = window.document.createElement("a");
      link.href = url;
      link.download = doc!.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch {
      toast.error("Could not download the sales order.");
    }
  }
  return (
    <section className="grid min-w-0 gap-2 rounded-md border p-3 text-sm">
      <h3 className="flex items-center gap-2 font-medium">
        <FileText className="size-4 text-muted-foreground" /> Sales Order
      </h3>
      {record.sales_order_number && (
        <p className="break-words [overflow-wrap:anywhere]">
          <span className="text-muted-foreground">Number · </span>
          {record.sales_order_number}
        </p>
      )}
      {!doc ? (
        <p className="text-muted-foreground">Sales order not recorded</p>
      ) : (
        <>
          <p className="break-all font-medium">{doc.name}</p>
          <p className="text-xs text-muted-foreground">
            {doc.mime === "application/pdf" ? "PDF" : doc.mime === "image/png" ? "PNG" : "JPEG"} ·{" "}
            {fileSize(doc.size)}
          </p>
          <p className="text-xs text-muted-foreground">
            Uploaded by {personName(people.get(doc.uploaded_by))}
            {doc.uploaded_at && ` · ${dhakaTime(doc.uploaded_at, true)}`}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setPreview(!preview)}>
              {preview ? "Hide Preview" : "Preview Sales Order"}
            </Button>
            <Button size="sm" variant="outline" onClick={() => void download()}>
              Download Sales Order
            </Button>
          </div>
          {preview && <OrderPreview key={doc.path} document={doc} />}
        </>
      )}
      {editable && !editing && (
        <Button
          size="sm"
          variant="outline"
          className="w-fit max-w-full"
          onClick={() => {
            setReference(record.sales_order_pending?.reference ?? record.sales_order_number ?? "");
            setFile(null);
            setEditing(true);
            setError("");
          }}
        >
          {doc ? "Replace Sales Order" : "Attach Sales Order"}
        </Button>
      )}
      {doc &&
        !editable &&
        record.status === "confirmed" &&
        record.can_approve &&
        !record.has_delivery_history && (
          <p className="text-xs text-muted-foreground">
            Return for correction before replacing an approved sales order.
          </p>
        )}
      {record.sales_order_pending && (
        <p className="text-xs text-muted-foreground break-words">
          Pending upload: {record.sales_order_pending.name}
        </p>
      )}
      {editable && record.sales_order_pending && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!!stage}
          onClick={() => void execute(true)}
        >
          Discard pending upload
        </Button>
      )}
      {editing && editable && (
        <>
          <SalesOrderFields
            reference={reference}
            setReference={setReference}
            file={file}
            setFile={setFile}
            record={record}
            disabled={!!stage}
          />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={!!stage} onClick={() => void execute()}>
              Save Sales Order
            </Button>
            <Button
              size="sm"
              disabled={!!stage}
              variant="ghost"
              onClick={() => {
                setEditing(false);
                setFile(null);
              }}
            >
              Cancel
            </Button>
          </div>
        </>
      )}
      {stage && (
        <p role="status" aria-live="polite" className="text-muted-foreground">
          {stage}
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
