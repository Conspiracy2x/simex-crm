import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import { LeadDetail } from "@/components/crm/lead-detail";

export const Route = createFileRoute("/_authenticated/_app/leads/$leadId")({
  head: () => ({
    meta: [
      { title: "Lead details · SIMEX CRM" },
      { name: "description", content: "Lead overview, ownership, activities, tasks and history." },
      { property: "og:title", content: "Lead details · SIMEX CRM" },
      {
        property: "og:description",
        content: "Lead overview, ownership, activities, tasks and history.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: LeadPage,
});

function LeadPage() {
  const { leadId } = Route.useParams();
  return (
    <div className="mx-auto flex h-full max-w-4xl flex-col p-0 sm:p-6">
      <Link
        to="/leads"
        className="mb-3 hidden items-center gap-1 text-sm text-muted-foreground hover:text-foreground sm:inline-flex"
      >
        <ChevronLeft className="size-4" /> All leads
      </Link>
      <div className="min-h-0 flex-1 overflow-hidden border bg-card sm:rounded-xl sm:shadow-panel">
        <LeadDetail leadId={leadId} />
      </div>
    </div>
  );
}
