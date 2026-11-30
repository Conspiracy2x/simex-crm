import { useState } from "react";
import { useSuspenseQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus, Trash2, Save, NotebookPen } from "lucide-react";
import { notesOptions } from "@/lib/feature-data";
import { supabase } from "@/integrations/supabase/client";
import { useMe } from "@/hooks/use-me";
import type { Tables } from "@/lib/crm";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";
import { Empty, fmtDate } from "./common";
export function NotesWorkspace() {
  const me = useMe();
  const qc = useQueryClient();
  const { data } = useSuspenseQuery(notesOptions);
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [id, setId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState<string | null>(null);
  function edit(n?: Tables<"personal_notes">) {
    setId(n?.id ?? null);
    setTitle(n?.title ?? "");
    setContent(n?.content ?? "");
    setOpen(true);
  }
  async function save() {
    setBusy(true);
    const payload = { title: title.trim(), content };
    const r = id
      ? await supabase.from("personal_notes").update(payload).eq("id", id)
      : await supabase
          .from("personal_notes")
          .insert({ ...payload, user_id: me.id, organization_id: me.profile.organization_id });
    setBusy(false);
    if (r.error) return void toast.error(r.error.message);
    await qc.invalidateQueries({ queryKey: ["personal-notes"] });
    setOpen(false);
    toast.success("Note saved");
  }
  async function remove() {
    if (!del) return;
    const { error } = await supabase.from("personal_notes").delete().eq("id", del);
    if (error) return void toast.error(error.message);
    await qc.invalidateQueries({ queryKey: ["personal-notes"] });
    setDel(null);
    toast.success("Note deleted");
  }
  const rows = data.filter((n) =>
    `${n.title} ${n.content}`.toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          aria-label="Search notes"
          placeholder="Search notes"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <Button onClick={() => edit()}>
          <Plus />
          New note
        </Button>
      </div>
      {rows.length === 0 ? (
        <Empty icon={NotebookPen} title="No notes" />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((n) => (
            <article key={n.id} className="min-w-0 rounded-lg border bg-card p-4">
              <div className="flex items-start gap-2">
                <Button
                  variant="ghost"
                  className="h-auto min-w-0 flex-1 justify-start whitespace-normal p-0 text-left"
                  onClick={() => edit(n)}
                >
                  {n.title}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Delete ${n.title}`}
                  onClick={() => setDel(n.id)}
                >
                  <Trash2 />
                </Button>
              </div>
              <p className="mt-2 line-clamp-4 whitespace-pre-wrap break-words text-sm text-muted-foreground">
                {n.content}
              </p>
              <p className="mt-3 text-xs text-muted-foreground">
                Created {fmtDate(n.created_at)} · Updated {fmtDate(n.updated_at, true)}
              </p>
            </article>
          ))}
        </div>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{id ? "Edit note" : "New note"}</DialogTitle>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <Label htmlFor="note-title">Title</Label>
            <Input
              id="note-title"
              required
              maxLength={200}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <Label htmlFor="note-content">Content</Label>
            <Textarea
              id="note-content"
              rows={10}
              maxLength={50000}
              value={content}
              onChange={(e) => setContent(e.target.value)}
            />
            <Button type="submit" disabled={busy || !title.trim()}>
              <Save />
              Save note
            </Button>
          </form>
        </DialogContent>
      </Dialog>
      <AlertDialog open={!!del} onOpenChange={(o) => !o && setDel(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete note?</AlertDialogTitle>
            <AlertDialogDescription>This note will be permanently removed.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void remove()}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
