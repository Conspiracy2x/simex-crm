import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Bell, CheckCheck } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageBody, PageHeader } from "@/components/crm/app-shell";
import { Empty, ErrorState, Loading, TimeAgo } from "@/components/crm/common";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMe } from "@/hooks/use-me";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/_app/notifications")({
  head: () => ({
    meta: [
      { title: "Notifications · SIMEX CRM" },
      {
        name: "description",
        content: "Assignments, transfers, approvals, tasks and follow-up reminders.",
      },
      { property: "og:title", content: "Notifications · SIMEX CRM" },
      {
        property: "og:description",
        content: "Assignments, transfers, approvals, tasks and follow-up reminders.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: NotificationsPage,
});

function NotificationsPage() {
  const me = useMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [tab, setTab] = useState<"all" | "unread">("all");
  const [page, setPage] = useState(0);
  const q = useQuery({
    queryKey: ["notifications", "list", tab, page],
    placeholderData: (p) => p,
    queryFn: async () => {
      let query = supabase
        .from("notifications")
        .select("*", { count: "exact" })
        .eq("user_id", me.id);
      if (tab === "unread") query = query.is("read_at", null);
      const { data, error, count } = await query
        .order("created_at", { ascending: false })
        .range(page * 30, page * 30 + 29);
      if (error) throw error;
      return { rows: data ?? [], count: count ?? 0 };
    },
  });

  async function markAll() {
    const { error } = await supabase
      .from("notifications")
      .update({ read_at: new Date().toISOString() })
      .eq("user_id", me.id)
      .is("read_at", null);
    if (error) return void toast.error(error.message);
    void qc.invalidateQueries({ queryKey: ["notifications"] });
    toast.success("All caught up");
  }
  async function open(n: { id: string; read_at: string | null; link: string | null }) {
    if (!n.read_at) {
      await supabase
        .from("notifications")
        .update({ read_at: new Date().toISOString() })
        .eq("id", n.id);
      void qc.invalidateQueries({ queryKey: ["notifications"] });
    }
    if (n.link) navigate({ to: n.link });
  }

  return (
    <div>
      <PageHeader
        title="Notifications"
        actions={
          <Button variant="outline" onClick={markAll}>
            <CheckCheck /> Mark all as read
          </Button>
        }
      />
      <PageBody className="max-w-3xl space-y-4">
        <Tabs
          value={tab}
          onValueChange={(v) => {
            setTab(v as "all" | "unread");
            setPage(0);
          }}
        >
          <TabsList>
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="unread">Unread</TabsTrigger>
          </TabsList>
        </Tabs>
        {q.error ? (
          <ErrorState error={q.error} />
        ) : q.isLoading ? (
          <Loading />
        ) : (q.data?.rows.length ?? 0) === 0 ? (
          <Empty
            icon={Bell}
            title={tab === "unread" ? "No unread notifications" : "No notifications yet"}
          />
        ) : (
          <div className="divide-y overflow-hidden rounded-xl border bg-card">
            {q.data!.rows.map((n) => (
              <button
                key={n.id}
                onClick={() => open(n)}
                className={cn(
                  "flex w-full items-start gap-3 p-4 text-left hover:bg-accent",
                  !n.read_at && "bg-accent/50",
                )}
              >
                <span
                  className={cn(
                    "mt-1.5 size-2 shrink-0 rounded-full",
                    n.read_at ? "bg-transparent" : "bg-primary",
                  )}
                />
                <div className="min-w-0 flex-1">
                  <p className={cn("text-sm", !n.read_at && "font-semibold")}>{n.title}</p>
                  {n.body && <p className="text-sm text-muted-foreground">{n.body}</p>}
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    <TimeAgo date={n.created_at} />
                  </p>
                </div>
              </button>
            ))}
          </div>
        )}
        <div className="flex justify-end gap-2">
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
            disabled={(page + 1) * 30 >= (q.data?.count ?? 0)}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </Button>
        </div>
      </PageBody>
    </div>
  );
}
