import { createFileRoute } from "@tanstack/react-router";
import { PageHeader, PageBody } from "@/components/crm/app-shell";
import { NotesWorkspace } from "@/components/crm/notes-workspace";
import { notesOptions } from "@/lib/feature-data";
export const Route = createFileRoute("/_authenticated/_app/notes")({
  head: () => ({
    meta: [
      { title: "Personal notes · SIMEX CRM" },
      { name: "description", content: "Personal notes in your SIMEX CRM workspace." },
      { property: "og:title", content: "Personal notes · SIMEX CRM" },
      { property: "og:description", content: "Personal notes in your SIMEX CRM workspace." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context }) => context.queryClient.ensureQueryData(notesOptions),
  component: () => (
    <div>
      <PageHeader title="Personal notes" />
      <PageBody>
        <NotesWorkspace />
      </PageBody>
    </div>
  ),
});
