import { LeadLocationPicker } from "./lead-location-picker";
import { useMobileDialogViewport } from "@/hooks/use-mobile-dialog-viewport";
import { LeadSourceSelect } from "./lead-source-select";
import { categoryDb, useCompanyCategories } from "@/hooks/use-company-categories";
import { cloneElement, isValidElement, useEffect, useId, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CustomerLogo } from "./customer-logo";
import { optimizeCustomerLogo, saveCustomerLogo, useCustomerLogos } from "@/lib/customer-logos";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { AlertTriangle, Crosshair, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PRIORITIES, errMsg, formatMoney, type LeadPriority } from "@/lib/crm";
import { useMe } from "@/hooks/use-me";
import { useTeams } from "@/hooks/use-directory";
import { useOrgSettings } from "@/hooks/use-directory";
import { AddressAutocomplete } from "./address-autocomplete";
import { selectedAddressFields } from "@/lib/address-search";
import { useInvalidateLead, type Lead } from "@/hooks/use-leads";
import { getPosition, locationErrorMessage } from "@/lib/geolocation";
import {
  parsePlusCode,
  plusCodeForPoint,
  resolveShortPlusCode,
  type LocationPoint,
} from "@/lib/plus-code";
import { fromLocalInput, toLocalInput } from "./common";

type Dup = {
  id: string | null;
  name: string;
  company_name: string | null;
  accessible: boolean;
  match: string;
};

type LeadLocation = { text: string } & (
  | { kind: "ready"; point: LocationPoint | null }
  | { kind: "invalid"; message: string }
  | { kind: "short"; code: string; locality: string }
  | { kind: "choose"; matches: Awaited<ReturnType<typeof resolveShortPlusCode>> }
);

function locationFromPoint(point: LocationPoint | null): LeadLocation {
  return { kind: "ready", text: point ? plusCodeForPoint(point) : "", point };
}

export function LeadFormDialog({
  open,
  onOpenChange,
  lead,
  initialCoords,
  onSaved,
  initialValues,
}: {
  initialValues?: { name?: string; phone?: string; email?: string };
  open: boolean;
  onOpenChange: (o: boolean) => void;
  lead?: Lead | null;
  initialCoords?: LocationPoint | null;
  onSaved?: (id: string, position: LocationPoint | null) => void;
}) {
  const me = useMe();
  const { data: teams = [] } = useTeams();
  const { data: org } = useOrgSettings();
  const invalidate = useInvalidateLead();
  const navigate = useNavigate();
  const editing = !!lead;
  const qc = useQueryClient();
  const logo = useCustomerLogos(open && lead ? [lead.id] : []);
  const currentLogo = lead ? (logo.data?.[lead.id] ?? null) : null;
  const [logoChange, setLogoChange] = useState<Blob | null | undefined>(undefined);
  const [logoPreview, setLogoPreview] = useState("");
  const [logoBusy, setLogoBusy] = useState(false);
  const logoRequest = useRef(0);
  useEffect(() => {
    if (!logoChange) {
      setLogoPreview("");
      return;
    }
    const url = URL.createObjectURL(logoChange);
    setLogoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [logoChange]);
  async function changeLogo(file: File) {
    const request = ++logoRequest.current;
    setLogoBusy(true);
    try {
      const image = await optimizeCustomerLogo(file);
      if (request === logoRequest.current) setLogoChange(image);
    } catch (error) {
      if (request === logoRequest.current) toast.error(errMsg(error));
    } finally {
      if (request === logoRequest.current) setLogoBusy(false);
    }
  }
  async function finishLogo(leadId: string) {
    if (logoChange === undefined) return;
    try {
      await saveCustomerLogo(me.profile.organization_id, leadId, currentLogo, logoChange);
    } catch (error) {
      toast.error(`Lead saved. The logo could not be changed: ${errMsg(error)}`);
    } finally {
      await qc.invalidateQueries({ queryKey: ["crm-customer-logos"] });
    }
  }
  const categories = useCompanyCategories();
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const creationId = useRef<string | null>(null);
  const attemptedCreation = useRef(false);
  const [customBoq, setCustomBoq] = useState(false);
  const logoInput = useRef<HTMLInputElement>(null);
  const [dups, setDups] = useState<Dup[] | null>(null);
  const [confirmDup, setConfirmDup] = useState(false);
  const [f, setF] = useState(() => blank());
  const [location, setLocation] = useState(() => locationFromPoint(null));
  const [gpsPending, setGpsPending] = useState(false);
  const gpsRequest = useRef(0);
  const plusCodeId = useId();
  const [pickingLocation, setPickingLocation] = useState(false);
  const formScroll = useRef<HTMLDivElement>(null);
  const locationTrigger = useRef<HTMLButtonElement>(null);
  const scrollBeforePicker = useRef(0);
  const viewportStyle = useMobileDialogViewport(open);
  function resumeForm() {
    setPickingLocation(false);
    requestAnimationFrame(() => {
      if (formScroll.current) formScroll.current.scrollTop = scrollBeforePicker.current;
      locationTrigger.current?.focus({ preventScroll: true });
    });
  }

  function blank() {
    return {
      name: initialValues?.name ?? "",
      company_name: "",
      company_category_id: "",
      relationship_type: "prospect",
      customer_since: "",
      products_of_interest: "",
      contact_person: "",
      phone: initialValues?.phone ?? "",
      email: initialValues?.email ?? "",
      address: "",
      source: "",
      priority: "normal" as LeadPriority,
      team_id: me.profile.primary_team_id ?? "",
      next_follow_up_at: "",
      description: "",
      lead_date: new Date().toISOString().slice(0, 10),
      project_type: "",
      estimated_value: "",
      boq_status: "",
      boq_notes: "",
    };
  }

  useEffect(() => {
    if (!open) return;
    creationId.current = null;
    attemptedCreation.current = false;
    setDups(null);
    setPickingLocation(false);
    setCustomBoq(false);
    setLogoChange(undefined);
    setLogoBusy(false);
    setConfirmDup(false);
    setGpsPending(false);
    if (lead) {
      setF({
        name: lead.name,
        company_name: lead.company_name ?? "",
        company_category_id: lead.company_category_id ?? "",
        relationship_type: lead.relationship_type ?? "prospect",
        customer_since: lead.customer_since ?? "",
        products_of_interest: lead.products_of_interest ?? "",
        contact_person: lead.contact_person ?? "",
        phone: lead.phone ?? "",
        email: lead.email ?? "",
        address: lead.address ?? "",
        source: lead.source ?? "",
        priority: lead.priority,
        team_id: lead.team_id ?? "",
        next_follow_up_at: toLocalInput(lead.next_follow_up_at),
        description: lead.description ?? "",
        lead_date: lead.lead_date ?? "",
        project_type: lead.project_type ?? "",
        estimated_value: lead.estimated_value_text ?? lead.estimated_value?.toString() ?? "",
        boq_status: lead.boq_status ?? "",
        boq_notes: lead.boq_notes ?? "",
      });
      setLocation(
        locationFromPoint(
          lead.latitude != null && lead.longitude != null
            ? { lat: lead.latitude, lng: lead.longitude }
            : null,
        ),
      );
    } else {
      setF(blank());
      setLocation(locationFromPoint(initialCoords ?? null));
    }
    return () => {
      gpsRequest.current += 1;
      logoRequest.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, lead?.id, initialCoords?.lat, initialCoords?.lng]);

  useEffect(() => {
    if (!open || location.kind !== "short") return;
    const controller = new AbortController();
    let active = true;
    const timer = window.setTimeout(async () => {
      const timeout = window.setTimeout(() => controller.abort(), 10_000);
      let resolved: LeadLocation;
      try {
        const matches = await resolveShortPlusCode(
          location.code,
          location.locality,
          controller.signal,
        );
        if (matches.length === 1) {
          resolved = { text: location.text, kind: "ready", point: matches[0]!.point };
        } else if (matches.length > 1) {
          resolved = { text: location.text, kind: "choose", matches };
        } else {
          resolved = {
            text: location.text,
            kind: "invalid",
            message: "Locality not found. Check its spelling or paste the full Plus Code.",
          };
        }
      } catch {
        resolved = {
          text: location.text,
          kind: "invalid",
          message: "Could not look up the locality. Edit it or paste the full Plus Code.",
        };
      } finally {
        window.clearTimeout(timeout);
      }
      if (active) setLocation((current) => (current === location ? resolved : current));
    }, 400);
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, location]);

  function replaceLocation(next: LeadLocation) {
    gpsRequest.current += 1;
    setGpsPending(false);
    setLocation(next);
  }

  function changePlusCode(text: string) {
    const parsed = parsePlusCode(text);
    if (parsed.kind === "empty" || parsed.kind === "full") {
      replaceLocation({ text, kind: "ready", point: parsed.kind === "full" ? parsed.point : null });
    } else {
      replaceLocation({ text, ...parsed });
    }
  }

  const set =
    (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setF((s) => ({ ...s, [k]: e.target.value }));
  const teamChoices = teams.filter(
    (t) =>
      t.is_active &&
      (me.isAdmin || me.managedTeamIds.includes(t.id) || t.id === me.profile.primary_team_id),
  );
  const canChooseTeam = !editing && (me.isAdmin || me.managedTeamIds.length > 0);

  function useMyLocation() {
    if (!navigator.geolocation)
      return void toast.error("Location is not available in this browser");
    const request = ++gpsRequest.current;
    setGpsPending(true);
    getPosition(
      (position) => {
        if (request !== gpsRequest.current) return;
        replaceLocation(
          locationFromPoint({ lat: position.coords.latitude, lng: position.coords.longitude }),
        );
      },
      (error) => {
        if (request !== gpsRequest.current) return;
        setGpsPending(false);
        toast.error(locationErrorMessage(error));
      },
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pickingLocation) return;
    if (!f.name.trim()) return void toast.error("Lead name is required");
    if (submitting.current || busy || gpsPending || logoBusy || location.kind !== "ready") return;
    const point = location.point;
    const value = f.estimated_value.trim() ? Number(f.estimated_value) : null;
    if (!editing && value !== null && !/^\d{1,14}(?:\.\d{1,2})?$/.test(f.estimated_value.trim()))
      return void toast.error("Enter a non-negative BDT estimate with at most two decimal places");

    submitting.current = true;
    setBusy(true);
    try {
      // A retry after an uncertain response must not create a duplicate record.
      if (!editing && attemptedCreation.current && creationId.current) {
        const { data: existing, error } = await categoryDb
          .from("leads")
          .select("id,created_by")
          .eq("id", creationId.current)
          .maybeSingle();
        if (error) throw error;
        if (existing?.created_by === me.id) {
          toast.success("Lead already saved — recovered the previous submission.");
          void invalidate(existing.id);
          await finishLogo(existing.id);
          onSaved?.(existing.id, point);
          onOpenChange(false);
          return;
        }
      }
      const phoneChanged = !editing || (lead?.phone ?? "") !== f.phone.trim();
      const emailChanged = !editing || (lead?.email ?? "") !== f.email.trim().toLowerCase();
      if ((f.phone.trim() || f.email.trim()) && (phoneChanged || emailChanged) && !confirmDup) {
        const { data, error } = await supabase.rpc("find_lead_duplicates", {
          _phone: f.phone.trim(),
          _email: f.email.trim(),
          ...(lead ? { _exclude_id: lead.id } : {}),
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
        ...(!lead || f.company_category_id !== (lead.company_category_id ?? "")
          ? { company_category_id: f.company_category_id || null }
          : {}),
        relationship_type: f.relationship_type,
        customer_since: f.customer_since || null,
        products_of_interest: f.products_of_interest.trim() || null,
        contact_person: f.contact_person.trim() || null,
        phone: f.phone.trim() || null,
        email: f.email.trim() || null,
        address: f.address.trim() || null,
        latitude: point?.lat ?? null,
        longitude: point?.lng ?? null,
        source: f.source.trim() || null,
        ...(f.lead_date ? { lead_date: f.lead_date } : {}),
        priority: f.priority,
        next_follow_up_at: fromLocalInput(f.next_follow_up_at),
        description: f.description.trim() || null,
        ...(!editing
          ? { project_type: f.project_type.trim() || null, estimated_value: value }
          : {}),
        boq_status: f.boq_status.trim() || null,
        boq_notes: f.boq_notes.trim() || null,
      };
      if (editing && lead) {
        const { error } = await categoryDb
          .from("leads")
          .update(payload)
          .eq("id", lead.id)
          .select("id")
          .single();
        if (error) throw error;
        toast.success("Lead updated");
        void invalidate(lead.id);
        await finishLogo(lead.id);
        onSaved?.(lead.id, point);
      } else {
        creationId.current ??= crypto.randomUUID();
        attemptedCreation.current = true;
        const { data, error } = await categoryDb
          .from("leads")
          .insert({
            id: creationId.current,
            ...payload,
            team_id: f.team_id || null,
            organization_id: me.profile.organization_id,
            created_by: me.id,
          })
          .select("id")
          .single();
        if (error) throw error;
        toast.success("Lead created", {
          action: {
            label: "Open",
            onClick: () => navigate({ to: "/leads/$leadId", params: { leadId: data.id } }),
          },
        });
        void invalidate(data.id);
        await finishLogo(data.id);
        onSaved?.(data.id, point);
      }
      onOpenChange(false);
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      toast.error(
        code === "42501"
          ? "Your account or selected team is not authorized to save this lead."
          : code === "23505"
            ? "This lead may already have been saved. Try again to recover the previous submission."
            : "Could not save the lead. Check your connection and try again.",
      );
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && pickingLocation) {
          resumeForm();
          return;
        }
        if (!submitting.current) onOpenChange(next);
      }}
    >
      <DialogContent
        style={viewportStyle}
        className="crm-mobile-form-dialog flex max-h-[92dvh] min-w-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-[780px] sm:p-0"
      >
        <DialogHeader className="shrink-0 border-b px-4 pb-3 pt-4 pr-12 sm:px-6 sm:pt-6 sm:pr-12">
          <DialogTitle>
            {pickingLocation ? "Select location" : editing ? "Edit lead" : "Add lead"}
          </DialogTitle>
          <DialogDescription>
            {pickingLocation
              ? "Search or tap the map, then confirm the selected location."
              : editing
                ? "Ownership, team and status are changed with their own actions."
                : "New leads start as New, Normal priority and unassigned."}
          </DialogDescription>
        </DialogHeader>
        {pickingLocation && (
          <LeadLocationPicker
            address={f.address}
            point={location.kind === "ready" ? location.point : null}
            onCancel={resumeForm}
            onConfirm={(point, address) => {
              setF((previous) => ({ ...previous, address }));
              replaceLocation(locationFromPoint(point));
              resumeForm();
            }}
          />
        )}
        <form
          onSubmit={submit}
          className={pickingLocation ? "hidden" : "flex min-h-0 min-w-0 flex-1 flex-col"}
        >
          <div
            ref={formScroll}
            className="min-h-0 min-w-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6"
          >
            <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
              <h3 className="sm:col-span-2 text-sm font-semibold">Basic information</h3>
              <F label="Lead name *" className="sm:col-span-2">
                <Input value={f.name} onChange={set("name")} required maxLength={200} />
              </F>
              <F label="Company">
                <Input value={f.company_name} onChange={set("company_name")} />
              </F>
              <F label="Company category">
                <Select
                  value={f.company_category_id || "__none"}
                  disabled={!categories.isSuccess}
                  onValueChange={(v) =>
                    setF((previous) => ({
                      ...previous,
                      company_category_id: v === "__none" ? "" : v,
                    }))
                  }
                >
                  <SelectTrigger aria-label="Company category" className="w-full h-11">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none">Uncategorized</SelectItem>
                    {categories.data
                      ?.filter((c) => c.active || c.id === lead?.company_category_id)
                      .map((c) => (
                        <SelectItem key={c.id} value={c.id} disabled={!c.active}>
                          {c.name}
                          {c.active ? "" : " (Inactive)"}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
                {categories.isError && (
                  <span className="text-xs text-destructive">Categories unavailable</span>
                )}
              </F>
              <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
                {logoPreview ? (
                  <img
                    alt="Logo preview"
                    src={logoPreview}
                    className="size-12 rounded border object-contain"
                  />
                ) : (
                  <CustomerLogo
                    name={f.company_name || f.name}
                    path={logoChange === null ? null : currentLogo}
                    className="size-12"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <Label htmlFor={`${plusCodeId}-logo`}>Client logo</Label>
                  <input
                    id={`${plusCodeId}-logo`}
                    ref={logoInput}
                    className="hidden"
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    disabled={busy || logoBusy || (!!lead && !logo.isSuccess)}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) void changeLogo(file);
                      event.target.value = "";
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    className="mt-1"
                    disabled={busy || logoBusy || (!!lead && !logo.isSuccess)}
                    onClick={() => logoInput.current?.click()}
                  >
                    {logoBusy
                      ? "Preparing logo…"
                      : currentLogo || logoPreview
                        ? "Replace logo"
                        : "Choose logo"}
                  </Button>
                </div>
                {(currentLogo || logoPreview) && logoChange !== null && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy || logoBusy}
                    onClick={() => setLogoChange(currentLogo ? null : undefined)}
                  >
                    Remove logo
                  </Button>
                )}
              </div>
              <h3 className="col-span-full border-t pt-3 text-sm font-semibold">
                Customer and contact information
              </h3>
              <F label="Relationship">
                <Select
                  value={f.relationship_type}
                  onValueChange={(v) => setF({ ...f, relationship_type: v })}
                >
                  <SelectTrigger aria-label="Relationship" className="w-full h-11">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="prospect">Prospect</SelectItem>
                    <SelectItem value="customer">Existing customer</SelectItem>
                  </SelectContent>
                </Select>
              </F>
              {f.relationship_type === "customer" && (
                <F label="Customer since">
                  <Input type="date" value={f.customer_since} onChange={set("customer_since")} />
                </F>
              )}
              <F label="Products of interest">
                <Input value={f.products_of_interest} onChange={set("products_of_interest")} />
              </F>
              <F label="Contact person">
                <Input value={f.contact_person} onChange={set("contact_person")} />
              </F>
              <F label="Phone">
                <Input value={f.phone} onChange={set("phone")} inputMode="tel" />
              </F>
              <F label="Email">
                <Input value={f.email} onChange={set("email")} type="email" />
              </F>
              <h3 className="col-span-full border-t pt-3 text-sm font-semibold">
                Location information
              </h3>
              <F label="Address" className="sm:col-span-2">
                <AddressAutocomplete
                  value={f.address}
                  disabled={busy}
                  bias={
                    initialCoords ?? {
                      lat: org?.settings?.map_center_lat ?? 23.8103,
                      lng: org?.settings?.map_center_lng ?? 90.4125,
                    }
                  }
                  onChange={(address) => setF((s) => ({ ...s, address }))}
                  onSelect={(suggestion) => {
                    const { address, latitude, longitude } = selectedAddressFields(suggestion);
                    setF((s) => ({ ...s, address }));
                    replaceLocation(locationFromPoint({ lat: latitude, lng: longitude }));
                  }}
                />
                <Button
                  ref={locationTrigger}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-2 max-w-full"
                  disabled={busy || gpsPending}
                  onClick={() => {
                    scrollBeforePicker.current = formScroll.current?.scrollTop ?? 0;
                    setPickingLocation(true);
                  }}
                >
                  Select location on map
                </Button>
              </F>
              <F label="Plus Code" htmlFor={plusCodeId} className="sm:col-span-2">
                <div className="flex gap-2">
                  <Input
                    id={plusCodeId}
                    value={location.text}
                    onChange={(e) => changePlusCode(e.target.value)}
                    placeholder="e.g. RC67+426 Dhaka, Bangladesh"
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    maxLength={220}
                    disabled={busy}
                    aria-invalid={location.kind === "invalid"}
                    aria-describedby={`${plusCodeId}-help ${plusCodeId}-status`}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="shrink-0"
                    onClick={useMyLocation}
                    disabled={busy || gpsPending || logoBusy}
                    aria-label="Use my current location"
                  >
                    <Crosshair />
                  </Button>
                </div>
                <p id={`${plusCodeId}-help`} className="mt-1 text-xs text-muted-foreground">
                  Paste a full Plus Code or include the locality copied with a short code. Locality
                  lookup uses{" "}
                  <a
                    className="underline"
                    href="https://photon.komoot.io"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Photon
                  </a>{" "}
                  and{" "}
                  <a
                    className="underline"
                    href="https://www.openstreetmap.org/copyright"
                    target="_blank"
                    rel="noreferrer"
                  >
                    OpenStreetMap data
                  </a>
                  .
                </p>
                <p
                  id={`${plusCodeId}-status`}
                  role="status"
                  className={
                    location.kind === "invalid"
                      ? "mt-1 text-xs text-destructive"
                      : "mt-1 text-xs text-muted-foreground"
                  }
                >
                  {gpsPending && "Finding your location…"}
                  {!gpsPending && location.kind === "short" && "Looking up the locality…"}
                  {!gpsPending && location.kind === "invalid" && location.message}
                  {!gpsPending &&
                    location.kind === "ready" &&
                    location.point &&
                    "The map pin will use this location when saved."}
                  {!gpsPending &&
                    location.kind === "choose" &&
                    "More than one locality matched. Choose the correct one."}
                </p>
                {location.kind === "choose" && (
                  <ul className="mt-2 grid gap-1">
                    {location.matches.map((match) => (
                      <li key={match.code}>
                        <Button
                          type="button"
                          variant="outline"
                          className="h-auto min-h-9 w-full justify-start whitespace-normal text-left"
                          onClick={() =>
                            replaceLocation({ text: match.code, kind: "ready", point: match.point })
                          }
                        >
                          {match.label}
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </F>
              <h3 className="col-span-full border-t pt-3 text-sm font-semibold">Lead management</h3>
              <F label="Lead source">
                <LeadSourceSelect
                  enabled={open}
                  value={f.source}
                  onChange={(source) => setF((previous) => ({ ...previous, source }))}
                />
              </F>
              <F label="Priority">
                <Select
                  value={f.priority}
                  onValueChange={(v) => setF((s) => ({ ...s, priority: v as LeadPriority }))}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PRIORITIES.map((p) => (
                      <SelectItem key={p.value} value={p.value}>
                        {p.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </F>
              {canChooseTeam && (
                <F label="Owning team">
                  <Select
                    value={f.team_id}
                    onValueChange={(v) => setF((s) => ({ ...s, team_id: v }))}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Primary team" />
                    </SelectTrigger>
                    <SelectContent>
                      {teamChoices.map((t) => (
                        <SelectItem key={t.id} value={t.id}>
                          {t.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </F>
              )}
              <F label="Lead date">
                <Input type="date" value={f.lead_date} onChange={set("lead_date")} />
              </F>
              <F label="Next follow-up">
                <Input
                  type="datetime-local"
                  value={f.next_follow_up_at}
                  onChange={set("next_follow_up_at")}
                />
              </F>
              <h3 className="col-span-full border-t pt-3 text-sm font-semibold">
                Additional information
              </h3>
              <F label="Description" className="sm:col-span-2">
                <Textarea value={f.description} onChange={set("description")} rows={3} />
              </F>
            </div>
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                Project details (optional)
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {!editing && (
                  <>
                    <F label="Initial project name">
                      <Input
                        value={f.project_type}
                        onChange={set("project_type")}
                        maxLength={200}
                        placeholder="Project name"
                      />
                    </F>
                    <F label="Estimated value (BDT ৳)">
                      <Input
                        placeholder="e.g. 500000"
                        value={f.estimated_value}
                        onChange={set("estimated_value")}
                        inputMode="decimal"
                      />
                      {f.estimated_value.trim() !== "" &&
                        Number.isFinite(Number(f.estimated_value)) && (
                          <p className="mt-1 text-xs text-muted-foreground">
                            = {formatMoney(Number(f.estimated_value))}
                          </p>
                        )}
                    </F>
                  </>
                )}{" "}
                {editing && (
                  <p className="text-sm text-muted-foreground">
                    Manage estimates and stages in Customer projects.
                  </p>
                )}
                <F label="BOQ status">
                  <Select
                    value={customBoq ? "__custom" : f.boq_status || "__none"}
                    onValueChange={(v) => {
                      setCustomBoq(v === "__custom");
                      if (v !== "__custom")
                        setF((previous) => ({ ...previous, boq_status: v === "__none" ? "" : v }));
                    }}
                  >
                    <SelectTrigger className="w-full h-11" aria-label="BOQ status">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none">Not specified</SelectItem>
                      <SelectItem value="__custom">Custom status…</SelectItem>
                      {[
                        ...new Set([
                          "Not started",
                          "Draft",
                          "Sent",
                          ...(f.boq_status ? [f.boq_status] : []),
                        ]),
                      ].map((status) => (
                        <SelectItem key={status} value={status}>
                          {status}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {customBoq && (
                    <Input
                      aria-label="Custom BOQ status"
                      value={f.boq_status}
                      onChange={set("boq_status")}
                      className="mt-2"
                    />
                  )}
                </F>
                <F label="BOQ notes" className="sm:col-span-3">
                  <Textarea value={f.boq_notes} onChange={set("boq_notes")} rows={2} />
                </F>
              </div>
            </div>

            {dups && dups.length > 0 && (
              <div className="rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm">
                <p className="flex items-center gap-2 font-medium">
                  <AlertTriangle className="size-4 text-warning" /> Possible duplicate
                </p>
                <ul className="mt-2 space-y-1">
                  {dups.map((d, index) => (
                    <li key={d.id ?? `restricted-${index}`}>
                      {d.name}
                      {d.company_name ? ` · ${d.company_name}` : ""}{" "}
                      <span className="text-muted-foreground">(same {d.match})</span>
                    </li>
                  ))}
                </ul>
                <label className="mt-3 flex items-center gap-2">
                  <Checkbox
                    checked={confirmDup}
                    onCheckedChange={(c) => setConfirmDup(c === true)}
                  />
                  Save anyway — this is a different lead
                </label>
              </div>
            )}
          </div>
          <DialogFooter className="shrink-0 flex-col-reverse gap-2 border-t bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:flex-row sm:px-6">
            <Button
              type="button"
              variant="ghost"
              className="w-full sm:w-auto"
              disabled={busy}
              onClick={() => {
                if (!submitting.current) onOpenChange(false);
              }}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              className="w-full sm:w-auto"
              disabled={
                busy ||
                gpsPending ||
                logoBusy ||
                location.kind !== "ready" ||
                (!!dups?.length && !confirmDup)
              }
            >
              {busy && <Loader2 className="animate-spin" />}{" "}
              {editing ? "Save changes" : "Create lead"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function F({
  label,
  children,
  className,
  htmlFor,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
  htmlFor?: string;
}) {
  const id = useId();
  const field =
    isValidElement<{ id?: string }>(children) &&
    (children.type === Input || children.type === Textarea)
      ? cloneElement(children, { id: htmlFor ?? id })
      : children;
  return (
    <div
      className={`min-w-0 [&_input]:min-w-0 [&_input]:max-w-full [&_[role=combobox]]:min-w-0 [&_[role=combobox]]:max-w-full ${className ?? ""}`}
    >
      <Label htmlFor={htmlFor ?? id} className="mb-1.5 block text-xs font-medium">
        {label}
      </Label>
      {field}
    </div>
  );
}
