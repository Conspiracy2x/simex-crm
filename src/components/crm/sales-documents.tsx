import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useMe } from "@/hooks/use-me";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const bucket = supabase.storage.from("crm-sales-documents");
export function SalesDocuments({
  order,
  delivery,
  record,
  allowUpload,
}: {
  order?: string;
  record?: { kind: "historical" | "meeting"; id: string };
  delivery?: string;
  allowUpload: boolean;
}) {
  const { profile } = useMe();
  const qc = useQueryClient();
  const prefix = `${profile.organization_id}/${record ? `${record.kind}/${record.id}` : `${order}/${delivery ?? "order"}`}`;
  const key = ["crm-sales-documents", prefix];
  const [uploading, setUploading] = useState(false);
  const files = useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data, error } = await bucket.list(prefix, {
        limit: 100,
        sortBy: { column: "created_at", order: "desc" },
      });
      if (error) throw error;
      return data ?? [];
    },
  });
  async function upload(file: File) {
    setUploading(true);
    try {
      const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-120) || "document";
      const { error } = await bucket.upload(`${prefix}/${crypto.randomUUID()}-${safe}`, file);
      if (error) throw error;
      await qc.invalidateQueries({ queryKey: key });
      toast.success("Supporting document uploaded");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setUploading(false);
    }
  }
  async function get(name: string) {
    try {
      const { data, error } = await bucket.download(`${prefix}/${name}`);
      if (error) throw error;
      const url = URL.createObjectURL(data);
      const link = document.createElement("a");
      link.href = url;
      link.download = name.slice(37);
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }
  return (
    <div className="space-y-2 border-t pt-2">
      <p className="text-sm font-medium">Supporting documents</p>
      {files.isError && <p className="text-xs text-destructive">{files.error.message}</p>}
      {files.data?.map((file) => (
        <Button
          key={file.name}
          variant="link"
          size="sm"
          className="max-w-full"
          onClick={() => void get(file.name)}
        >
          <span className="truncate">{file.name.slice(37)}</span>
        </Button>
      ))}
      {allowUpload && (
        <Input
          type="file"
          aria-label="Upload supporting document"
          accept=".pdf,.jpg,.jpeg,.png,.webp,.txt,.csv,.xlsx,.docx"
          disabled={uploading}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void upload(file);
            e.target.value = "";
          }}
        />
      )}
    </div>
  );
}
