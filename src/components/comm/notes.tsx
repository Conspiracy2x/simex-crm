import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Lock, Trash2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useMe } from "@/hooks/use-me";
import { usePeopleMap, personName } from "@/hooks/use-directory";
import { errMsg } from "@/lib/crm";
import { notesOptions } from "@/lib/comm/data";
import { Section, fmtDate } from "@/components/crm/common";

/** Shared internal notes on a conversation. They stay inside the CRM and are never sent to the customer. */
export function ConversationNotes({
  conversationId,
  canWrite,
}: {
  conversationId: string;
  canWrite: boolean;
}) {
  const me = useMe();
  const people = usePeopleMap();
  const qc = useQueryClient();
  const notes = useQuery(notesOptions(conversationId));
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  async function add() {
    if (!canWrite || !text.trim()) return;
    setBusy(true);
    const { error } = await supabase.rpc("comm_add_note", {
      _conversation: conversationId,
      _body: text,
    });
    setBusy(false);
    if (error) return void toast.error(errMsg(error));
    setText("");
    await qc.invalidateQueries({ queryKey: notesOptions(conversationId).queryKey });
  }
  async function remove(id: string) {
    const { error } = await supabase.rpc("comm_delete_note", { _note: id });
    if (error) return void toast.error(errMsg(error));
    await qc.invalidateQueries({ queryKey: notesOptions(conversationId).queryKey });
  }

  return (
    <Section title="Internal notes">
      <p className="mb-2 flex items-center gap-1.5 text-xs text-muted-foreground">
        <Lock className="size-3.5 shrink-0" /> Visible to your team in the CRM only — never sent to
        the customer.
      </p>
      {notes.isLoading && <Loader2 className="size-4 animate-spin" />}
      <ul className="space-y-2" data-testid="comm-notes">
        {(notes.data ?? []).map((n) => (
          <li key={n.id} className="rounded-md border bg-warning/5 p-2 text-sm">
            <p className="whitespace-pre-wrap break-words">{n.body}</p>
            <div className="mt-1 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 text-[11px] text-muted-foreground">
              <span className="truncate">
                {personName(people.get(n.author_id ?? ""))} · {fmtDate(n.created_at, true)}
              </span>
              {canWrite && (n.author_id === me.id || me.isOwner) && (
                <button
                  type="button"
                  aria-label="Delete note"
                  onClick={() => void remove(n.id)}
                  className="hover:text-destructive"
                >
                  <Trash2 className="size-3.5" />
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {canWrite && (
        <div className="mt-2 grid gap-2">
          <Textarea
            aria-label="New internal note"
            placeholder="Add a note for your team…"
            rows={2}
            maxLength={4000}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div>
            <Button size="sm" variant="outline" onClick={add} disabled={busy || !text.trim()}>
              {busy && <Loader2 className="animate-spin" />} Add note
            </Button>
          </div>
        </div>
      )}
    </Section>
  );
}
