import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Fragment, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageBody, PageHeader } from "@/components/crm/app-shell";
import { ErrorState, Loading, NONE, PersonSelect, fmtDate } from "@/components/crm/common";
import { NoAccess } from "@/components/crm/no-access";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useMe } from "@/hooks/use-me";
import { usePeople, usePeopleMap, personName } from "@/hooks/use-directory";

export const Route = createFileRoute("/_authenticated/_app/audit")({
  head: () => ({
    meta: [
      { title: "Audit log · SIMEX CRM" },
      { name: "description", content: "Append-only record of important CRM events." },
      { property: "og:title", content: "Audit log · SIMEX CRM" },
      { property: "og:description", content: "Append-only record of important CRM events." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Audit,
});

const ENTITY_TYPES = [
  "lead",
  "profile",
  "team",
  "territory",
  "organizations",
  "organization_settings",
];

function auditPayload(value: unknown, hideProjectValues: boolean) {
  return JSON.stringify(
    value,
    (key, field: unknown) =>
      hideProjectValues &&
      ["estimated_value", "locked_in_value", "secured_value_text", "value"].includes(key)
        ? "See customer details"
        : field,
    2,
  );
}

function Audit() {
  const me = useMe();
  const { data: people = [] } = usePeople();
  const peopleMap = usePeopleMap();
  const [action, setAction] = useState("");
  const [entity, setEntity] = useState(NONE);
  const [actor, setActor] = useState<string | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["audit", { action, entity, actor, from, to, page }],
    enabled: me.isAdmin,
    placeholderData: (p) => p,
    queryFn: async () => {
      let query = supabase.from("audit_logs").select("*", { count: "exact" });
      if (action.trim()) query = query.ilike("action", `%${action.trim().replace(/[%,]/g, "")}%`);
      if (entity !== NONE) query = query.eq("entity_type", entity);
      if (actor) query = query.eq("actor_id", actor);
      if (from) query = query.gte("created_at", new Date(from).toISOString());
      if (to) query = query.lte("created_at", new Date(to + "T23:59:59").toISOString());
      const { data, error, count } = await query
        .order("created_at", { ascending: false })
        .range(page * 50, page * 50 + 49);
      if (error) throw error;
      return { rows: data ?? [], count: count ?? 0 };
    },
  });
  if (!me.isAdmin) return <NoAccess />;
  return (
    <div>
      <PageHeader
        title="Audit log"
        description="Append-only: entries can't be edited or deleted by anyone using the app."
      />
      <PageBody className="space-y-4">
        <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap">
          <Input
            className="w-full sm:w-48"
            placeholder="Action contains…"
            value={action}
            onChange={(e) => {
              setAction(e.target.value);
              setPage(0);
            }}
          />
          <Select
            value={entity}
            onValueChange={(v) => {
              setEntity(v);
              setPage(0);
            }}
          >
            <SelectTrigger className="w-full sm:w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>All entities</SelectItem>
              {ENTITY_TYPES.map((e) => (
                <SelectItem key={e} value={e}>
                  {e}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="min-w-0 sm:w-52">
            <PersonSelect
              people={people}
              value={actor}
              onChange={(v) => {
                setActor(v);
                setPage(0);
              }}
              allowNone
              noneLabel="Any actor"
            />
          </div>
          <Input
            type="date"
            className="w-full sm:w-40"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              setPage(0);
            }}
            aria-label="From date"
          />
          <Input
            type="date"
            className="w-full sm:w-40"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              setPage(0);
            }}
            aria-label="To date"
          />
        </div>
        {q.error ? (
          <ErrorState error={q.error} />
        ) : (
          <div className="overflow-hidden rounded-xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8" />
                  <TableHead>When</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Entity</TableHead>
                  <TableHead>Actor</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {q.isLoading && (
                  <TableRow>
                    <TableCell colSpan={5}>
                      <Loading />
                    </TableCell>
                  </TableRow>
                )}
                {(q.data?.rows ?? []).map((r) => (
                  <Fragment key={r.id}>
                    <TableRow
                      className="cursor-pointer"
                      onClick={() => setOpen(open === r.id ? null : r.id)}
                    >
                      <TableCell>
                        {open === r.id ? (
                          <ChevronDown className="size-4" />
                        ) : (
                          <ChevronRight className="size-4" />
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-sm">
                        {fmtDate(r.created_at, true)}
                      </TableCell>
                      <TableCell>
                        <Badge variant="secondary" className="font-mono text-[11px]">
                          {r.action}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-sm">
                        {r.entity_type}{" "}
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {r.entity_id?.slice(0, 8)}
                        </span>
                      </TableCell>
                      <TableCell className="text-sm">
                        {r.actor_id ? personName(peopleMap.get(r.actor_id)) : "System"}
                      </TableCell>
                    </TableRow>
                    {open === r.id && (
                      <TableRow>
                        <TableCell colSpan={5} className="bg-muted/50">
                          <div className="grid gap-3 md:grid-cols-2">
                            <div>
                              <p className="mb-1 text-xs font-semibold">Before</p>
                              <pre className="max-h-64 overflow-auto rounded-md bg-card p-2 font-mono text-xs">
                                {auditPayload(r.old_values, r.entity_type === "lead") ?? "—"}
                              </pre>
                            </div>
                            <div>
                              <p className="mb-1 text-xs font-semibold">After</p>
                              <pre className="max-h-64 overflow-auto rounded-md bg-card p-2 font-mono text-xs">
                                {auditPayload(r.new_values, r.entity_type === "lead") ?? "—"}
                              </pre>
                            </div>
                          </div>
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                ))}
              </TableBody>
            </Table>
            <div className="flex flex-col gap-2 border-t px-3 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
              <span className="text-muted-foreground">{q.data?.count ?? 0} entries</span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page === 0}
                  onClick={() => setPage((p) => p - 1)}
                >
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={(page + 1) * 50 >= (q.data?.count ?? 0)}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          </div>
        )}
      </PageBody>
    </div>
  );
}
