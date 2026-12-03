import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Bell, FileText, Loader2, Plus, Trash2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useMe } from "@/hooks/use-me";
import { errMsg } from "@/lib/crm";
import { commPrefsOptions, type CommPreferences } from "@/lib/comm/data";
import {
  TEMPLATE_NAME_RE,
  fillTemplate,
  templateBodyProblem,
  templateParamCount,
} from "@/lib/comm/rules";
import {
  createWhatsAppTemplate,
  deleteWhatsAppTemplate,
  listAllWhatsAppTemplates,
} from "@/lib/communications.functions";

const PREFS: { key: keyof CommPreferences; label: string; hint: string }[] = [
  {
    key: "notify_whatsapp",
    label: "New WhatsApp messages",
    hint: "For conversations assigned to you or on your leads",
  },
  { key: "notify_email", label: "New emails", hint: "For your own mailbox" },
  {
    key: "notify_assigned",
    label: "Conversations assigned to me",
    hint: "When a manager or admin assigns a chat to you",
  },
];

export function NotificationPrefsCard() {
  const me = useMe();
  const qc = useQueryClient();
  const prefs = useQuery(commPrefsOptions);
  async function set(key: keyof CommPreferences, value: boolean) {
    const next = {
      ...(prefs.data ?? { notify_whatsapp: true, notify_email: true, notify_assigned: true }),
      [key]: value,
    };
    qc.setQueryData(commPrefsOptions.queryKey, next);
    const { error } = await supabase
      .from("comm_preferences")
      .upsert(
        { user_id: me.id, organization_id: me.profile.organization_id as string, ...next },
        { onConflict: "user_id" },
      );
    if (error) {
      toast.error(errMsg(error));
      await qc.invalidateQueries({ queryKey: commPrefsOptions.queryKey });
    }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Bell className="size-5" /> My notifications
        </CardTitle>
        <CardDescription>
          Choose which communication alerts appear in your notification center.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {PREFS.map((p) => (
          <div key={p.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
            <div className="min-w-0">
              <Label htmlFor={`pref-${p.key}`}>{p.label}</Label>
              <p className="text-xs text-muted-foreground">{p.hint}</p>
            </div>
            <Switch
              id={`pref-${p.key}`}
              disabled={!prefs.data}
              checked={prefs.data?.[p.key] ?? true}
              onCheckedChange={(v) => void set(p.key, v)}
            />
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function statusBadge(status: string) {
  if (status === "APPROVED")
    return <Badge className="bg-primary/15 text-primary hover:bg-primary/15">Approved</Badge>;
  if (status === "REJECTED") return <Badge variant="destructive">Rejected</Badge>;
  return (
    <Badge variant="outline">{status === "PENDING" ? "In review" : status.toLowerCase()}</Badge>
  );
}

export function TemplatesCard() {
  const qc = useQueryClient();
  const list = useServerFn(listAllWhatsAppTemplates);
  const create = useServerFn(createWhatsAppTemplate);
  const del = useServerFn(deleteWhatsAppTemplate);
  const q = useQuery({ queryKey: ["comm", "templates-admin"], queryFn: () => list() });
  const [open, setOpen] = useState(false);
  const [toDelete, setToDelete] = useState<string | null>(null);
  const [f, setF] = useState({
    name: "",
    language: "en_US",
    category: "UTILITY" as "UTILITY" | "MARKETING",
    body: "",
  });
  const [examples, setExamples] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const n = templateParamCount(f.body);
  const problem = useMemo(() => (f.body.trim() ? templateBodyProblem(f.body) : null), [f.body]);
  const exs = Array.from({ length: n }, (_, i) => examples[i] ?? "");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!TEMPLATE_NAME_RE.test(f.name))
      return void toast.error("Use lowercase letters, numbers and underscores for the name");
    if (problem) return void toast.error(problem);
    if (exs.some((x) => !x.trim())) return void toast.error("Give an example for every field");
    setBusy(true);
    try {
      const r = await create({
        data: { ...f, body: f.body.trim(), examples: exs.map((x) => x.trim()) },
      });
      if (!r.ok) throw new Error(r.error);
      toast.success(r.info ?? "Template submitted");
      setF({ name: "", language: f.language, category: f.category, body: "" });
      setExamples([]);
      setOpen(false);
      await qc.invalidateQueries({ queryKey: ["comm"] });
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  }
  async function confirmDelete() {
    if (!toDelete) return;
    const r = await del({ data: { name: toDelete } });
    setToDelete(null);
    if (!r.ok) return void toast.error(r.error);
    toast.success("Template deleted");
    await qc.invalidateQueries({ queryKey: ["comm"] });
  }

  const rows = q.data?.templates ?? [];
  return (
    <Card className="xl:col-span-2">
      <CardHeader className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 space-y-0">
        <div className="min-w-0 space-y-1.5">
          <CardTitle className="flex items-center gap-2">
            <FileText className="size-5" /> WhatsApp templates
          </CardTitle>
          <CardDescription>
            Approved templates start conversations or reply after the 24-hour window. Meta reviews
            each new template, usually within 48 hours.
          </CardDescription>
        </div>
        <Button size="sm" onClick={() => setOpen((v) => !v)}>
          <Plus /> New template
        </Button>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {open && (
          <form
            onSubmit={submit}
            className="grid gap-3 rounded-md border p-3"
            data-testid="template-form"
          >
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="grid gap-1.5">
                <Label htmlFor="tpl-name">Name</Label>
                <Input
                  id="tpl-name"
                  placeholder="order_update"
                  value={f.name}
                  onChange={(e) =>
                    setF((x) => ({
                      ...x,
                      name: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_"),
                    }))
                  }
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="tpl-lang">Language</Label>
                <Select
                  value={f.language}
                  onValueChange={(v) => setF((x) => ({ ...x, language: v }))}
                >
                  <SelectTrigger id="tpl-lang">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="en_US">English (US)</SelectItem>
                    <SelectItem value="en_GB">English (UK)</SelectItem>
                    <SelectItem value="en">English</SelectItem>
                    <SelectItem value="bn">Bengali</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="tpl-cat">Type</Label>
                <Select
                  value={f.category}
                  onValueChange={(v) =>
                    setF((x) => ({ ...x, category: v as "UTILITY" | "MARKETING" }))
                  }
                >
                  <SelectTrigger id="tpl-cat">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="UTILITY">Service update</SelectItem>
                    <SelectItem value="MARKETING">Marketing (charged by Meta)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="tpl-body">Message</Label>
              <Textarea
                id="tpl-body"
                rows={3}
                maxLength={1024}
                value={f.body}
                placeholder="Hello {{1}}, thank you for your interest in SIMEX. Your site visit is planned for {{2}}. Reply here if you need to change it."
                onChange={(e) => setF((x) => ({ ...x, body: e.target.value }))}
              />
              <p className="text-xs text-muted-foreground">
                Use {"{{1}}"}, {"{{2}}"}… for details filled in when sending.
              </p>
              {problem && <p className="text-xs text-destructive">{problem}</p>}
            </div>
            {n > 0 && (
              <div className="grid gap-2 sm:grid-cols-2">
                {exs.map((x, i) => (
                  <div key={i} className="grid gap-1.5">
                    <Label htmlFor={`tpl-ex-${i}`}>Example for {`{{${i + 1}}}`}</Label>
                    <Input
                      id={`tpl-ex-${i}`}
                      value={x}
                      onChange={(e) =>
                        setExamples(exs.map((v, j) => (j === i ? e.target.value : v)))
                      }
                    />
                  </div>
                ))}
              </div>
            )}
            {f.body.trim() && (
              <p className="whitespace-pre-wrap rounded-md bg-muted p-2">
                {fillTemplate(f.body, exs)}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={busy}>
                {busy && <Loader2 className="animate-spin" />} Submit for review
              </Button>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
            </div>
          </form>
        )}
        {q.isLoading ? (
          <Loader2 className="size-4 animate-spin" />
        ) : q.data?.error ? (
          <p className="rounded-md bg-destructive/10 p-2 text-destructive">{q.data.error}</p>
        ) : rows.length === 0 ? (
          <p className="text-muted-foreground">No templates yet.</p>
        ) : (
          <ul className="divide-y">
            {rows.map((t) => (
              <li
                key={`${t.name}|${t.language}`}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 py-2"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium break-all">{t.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {t.language} · {t.category.toLowerCase()}
                    </span>
                    {statusBadge(t.status)}
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{t.body}</p>
                  {t.reason && (
                    <p className="text-xs text-destructive">
                      Reason: {t.reason.replace(/_/g, " ").toLowerCase()}
                    </p>
                  )}
                </div>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={`Delete ${t.name}`}
                  onClick={() => setToDelete(t.name)}
                >
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      <AlertDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete template {toDelete}?</AlertDialogTitle>
            <AlertDialogDescription>
              It is removed from your WhatsApp Business account in every language. Meta does not
              allow the same name to be reused for 30 days.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void confirmDelete()}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
