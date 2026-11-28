import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { AlertTriangle, Crosshair, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PRIORITIES, errMsg, type LeadPriority } from "@/lib/crm";
import { useMe } from "@/hooks/use-me";
import { useTeams } from "@/hooks/use-directory";
import { useOrgSettings } from "@/hooks/use-directory";
import { AddressAutocomplete } from "./address-autocomplete";
import { selectedAddressFields } from "@/lib/address-search";
import { useInvalidateLead, type Lead } from "@/hooks/use-leads";
import { getPosition, locationErrorMessage } from "@/lib/geolocation";
import { fromLocalInput, toLocalInput } from "./common";

type Dup = { id: string; name: string; company_name: string | null; accessible: boolean; match: string };

export function LeadFormDialog({
  open, onOpenChange, lead, initialCoords, onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  lead?: Lead | null;
  initialCoords?: { lat: number; lng: number } | null;
  onSaved?: (id: string, position?: { lat: number; lng: number } | null) => void;
}) {
  const me = useMe();
  const { data: teams = [] } = useTeams();
  const { data: org } = useOrgSettings();
  const invalidate = useInvalidateLead();
  const navigate = useNavigate();
  const editing = !!lead;
  const [busy, setBusy] = useState(false);
  const [dups, setDups] = useState<Dup[] | null>(null);
  const [confirmDup, setConfirmDup] = useState(false);
  const [f, setF] = useState(() => blank());

  function blank() {
    return {
      name: "", company_name: "", contact_person: "", phone: "", email: "", address: "",
      latitude: "", longitude: "", source: "", priority: "normal" as LeadPriority,
      team_id: me.profile.primary_team_id ?? "", next_follow_up_at: "", description: "",
      lead_date: new Date().toISOString().slice(0, 10), project_type: "", estimated_value: "", boq_status: "", boq_notes: "",
    };
  }

  useEffect(() => {
    if (!open) return;
    setDups(null);
    setConfirmDup(false);
    if (lead) {
      setF({
        name: lead.name, company_name: lead.company_name ?? "", contact_person: lead.contact_person ?? "",
        phone: lead.phone ?? "", email: lead.email ?? "", address: lead.address ?? "",
        latitude: lead.latitude?.toString() ?? "", longitude: lead.longitude?.toString() ?? "",
        source: lead.source ?? "", priority: lead.priority, team_id: lead.team_id ?? "",
        next_follow_up_at: toLocalInput(lead.next_follow_up_at), description: lead.description ?? "", lead_date: lead.lead_date ?? "",
        project_type: lead.project_type ?? "", estimated_value: lead.estimated_value?.toString() ?? "",
        boq_status: lead.boq_status ?? "", boq_notes: lead.boq_notes ?? "",
      });
    } else {
      const b = blank();
      if (initialCoords) {
        b.latitude = initialCoords.lat.toFixed(6);
        b.longitude = initialCoords.lng.toFixed(6);
      }
      setF(b);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, lead?.id, initialCoords?.lat, initialCoords?.lng]);

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  const teamChoices = teams.filter((t) => t.is_active && (me.isAdmin || me.managedTeamIds.includes(t.id) || t.id === me.profile.primary_team_id));
  const canChooseTeam = !editing && (me.isAdmin || me.managedTeamIds.length > 0);

  function useMyLocation() {
    if (!navigator.geolocation) return void toast.error("Location is not available in this browser");
    getPosition(
      (p) => setF((s) => ({ ...s, latitude: p.coords.latitude.toFixed(6), longitude: p.coords.longitude.toFixed(6) })),
      (err) => toast.error(locationErrorMessage(err)),
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!f.name.trim()) return void toast.error("Lead name is required");
    const lat = f.latitude.trim() ? Number(f.latitude) : null;
    const lng = f.longitude.trim() ? Number(f.longitude) : null;
    if ((lat === null) !== (lng === null)) return void toast.error("Enter both latitude and longitude, or neither");
    if (lat !== null && (Number.isNaN(lat) || lat < -90 || lat > 90)) return void toast.error("Latitude must be between -90 and 90");
    if (lng !== null && (Number.isNaN(lng) || lng < -180 || lng > 180)) return void toast.error("Longitude must be between -180 and 180");
    const value = f.estimated_value.trim() ? Number(f.estimated_value) : null;
    if (value !== null && (Number.isNaN(value) || value < 0)) return void toast.error("Estimated value must be a positive number");

    setBusy(true);
    try {
      const phoneChanged = !editing || (lead?.phone ?? "") !== f.phone.trim();
      const emailChanged = !editing || (lead?.email ?? "") !== f.email.trim().toLowerCase();
      if ((f.phone.trim() || f.email.trim()) && (phoneChanged || emailChanged) && !confirmDup) {
        const { data, error } = await supabase.rpc("find_lead_duplicates", {
          _phone: f.phone.trim(), _email: f.email.trim(), ...(lead ? { _exclude_id: lead.id } : {}),
        });
        if (error) throw error;
        if (data && data.length > 0) {
          setDups(data as Dup[]);
          setBusy(false);
          return;
        }
      }
      const payload = {
        name: f.name.trim(),
        company_name: f.company_name.trim() || null,
        contact_person: f.contact_person.trim() || null,
        phone: f.phone.trim() || null,
        email: f.email.trim() || null,
        address: f.address.trim() || null,
        latitude: lat,
        longitude: lng,
        source: f.source.trim() || null,
        ...(f.lead_date ? { lead_date: f.lead_date } : {}),
        priority: f.priority,
        next_follow_up_at: fromLocalInput(f.next_follow_up_at),
        description: f.description.trim() || null,
        project_type: f.project_type.trim() || null,
        estimated_value: value,
        boq_status: f.boq_status.trim() || null,
        boq_notes: f.boq_notes.trim() || null,
      };
      if (editing && lead) {
        const { error } = await supabase.from("leads").update(payload).eq("id", lead.id);
        if (error) throw error;
        toast.success("Lead updated");
        invalidate(lead.id);
        onSaved?.(lead.id, lat !== null && lng !== null ? { lat, lng } : null);
      } else {
        const { data, error } = await supabase
          .from("leads")
          .insert({ ...payload, team_id: f.team_id || null, organization_id: me.profile.organization_id, created_by: me.id })
          .select("id")
          .single();
        if (error) throw error;
        toast.success("Lead created", {
          action: { label: "Open", onClick: () => navigate({ to: "/leads/$leadId", params: { leadId: data.id } }) },
        });
        invalidate(data.id);
        onSaved?.(data.id, lat !== null && lng !== null ? { lat, lng } : null);
      }
      onOpenChange(false);
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto p-4 sm:max-w-2xl sm:p-6">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit lead" : "Add lead"}</DialogTitle>
          <DialogDescription>
            {editing ? "Ownership, team and status are changed with their own actions." : "New leads start as New, Normal priority and unassigned."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <F label="Lead name *" className="sm:col-span-2"><Input value={f.name} onChange={set("name")} required maxLength={200} /></F>
            <F label="Company"><Input value={f.company_name} onChange={set("company_name")} /></F>
            <F label="Contact person"><Input value={f.contact_person} onChange={set("contact_person")} /></F>
            <F label="Phone"><Input value={f.phone} onChange={set("phone")} inputMode="tel" /></F>
            <F label="Email"><Input value={f.email} onChange={set("email")} type="email" /></F>
            <F label="Address" className="sm:col-span-2">
              {editing ? <Input value={f.address} onChange={set("address")} /> : (
                <AddressAutocomplete value={f.address} disabled={busy}
                  bias={initialCoords ?? { lat: org?.settings?.map_center_lat ?? 23.8103, lng: org?.settings?.map_center_lng ?? 90.4125 }}
                  onChange={(address) => setF((s) => ({ ...s, address }))}
                  onSelect={(suggestion) => setF((s) => ({ ...s, ...selectedAddressFields(suggestion) }))} />
              )}
            </F>
            <F label="Latitude"><Input value={f.latitude} onChange={set("latitude")} inputMode="decimal" placeholder="e.g. 23.8103" /></F>
            <F label="Longitude">
              <div className="flex gap-2">
                <Input value={f.longitude} onChange={set("longitude")} inputMode="decimal" placeholder="e.g. 90.4125" />
                <Button type="button" variant="outline" size="icon" onClick={useMyLocation} aria-label="Use my current location"><Crosshair /></Button>
              </div>
            </F>
            <F label="Lead source"><Input value={f.source} onChange={set("source")} placeholder="Referral, website, walk-in…" /></F>
            <F label="Priority">
              <Select value={f.priority} onValueChange={(v) => setF((s) => ({ ...s, priority: v as LeadPriority }))}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{PRIORITIES.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}</SelectContent>
              </Select>
            </F>
            {canChooseTeam && (
              <F label="Owning team">
                <Select value={f.team_id} onValueChange={(v) => setF((s) => ({ ...s, team_id: v }))}>
                  <SelectTrigger className="w-full"><SelectValue placeholder="Primary team" /></SelectTrigger>
                  <SelectContent>{teamChoices.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}</SelectContent>
                </Select>
              </F>
            )}
            <F label="Lead date"><Input type="date" value={f.lead_date} onChange={set("lead_date")} /></F>
            <F label="Next follow-up"><Input type="datetime-local" value={f.next_follow_up_at} onChange={set("next_follow_up_at")} /></F>
            <F label="Description" className="sm:col-span-2"><Textarea value={f.description} onChange={set("description")} rows={3} /></F>
          </div>
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">Project details (optional)</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <F label="Project type"><Input value={f.project_type} onChange={set("project_type")} placeholder="Residential, commercial…" /></F>
              <F label="Estimated value"><Input value={f.estimated_value} onChange={set("estimated_value")} inputMode="decimal" /></F>
              <F label="BOQ status"><Input value={f.boq_status} onChange={set("boq_status")} placeholder="Not started, draft, sent…" /></F>
              <F label="BOQ notes" className="sm:col-span-3"><Textarea value={f.boq_notes} onChange={set("boq_notes")} rows={2} /></F>
            </div>
          </div>

          {dups && dups.length > 0 && (
            <div className="rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm">
              <p className="flex items-center gap-2 font-medium"><AlertTriangle className="size-4 text-warning" /> Possible duplicate</p>
              <ul className="mt-2 space-y-1">
                {dups.map((d) => (
                  <li key={d.id}>
                    {d.name}{d.company_name ? ` · ${d.company_name}` : ""} <span className="text-muted-foreground">(same {d.match})</span>
                  </li>
                ))}
              </ul>
              <label className="mt-3 flex items-center gap-2">
                <Checkbox checked={confirmDup} onCheckedChange={(c) => setConfirmDup(c === true)} />
                Save anyway — this is a different lead
              </label>
            </div>
          )}

          <DialogFooter className="sticky bottom-0 -mx-4 flex-col-reverse gap-2 border-t bg-background px-4 pt-3 sm:mx-0 sm:flex-row sm:border-0 sm:px-0">
            <Button type="button" variant="ghost" className="w-full sm:w-auto" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" className="w-full sm:w-auto" disabled={busy || (!!dups?.length && !confirmDup)}>
              {busy && <Loader2 className="animate-spin" />} {editing ? "Save changes" : "Create lead"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function F({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={className}>
      <Label className="mb-1.5 block text-xs font-medium">{label}</Label>
      {children}
    </div>
  );
}
