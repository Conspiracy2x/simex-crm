import { createFileRoute } from "@tanstack/react-router";
import { PageHeader, PageBody } from "@/components/crm/app-shell";
import { AssetWorkspace } from "@/components/crm/asset-workspace";

export const Route = createFileRoute("/_authenticated/_app/files")({
  head: () => ({
    meta: [
      { title: "Files · SIMEX CRM" },
      { name: "description", content: "Files in your SIMEX CRM workspace." },
      { property: "og:title", content: "Files · SIMEX CRM" },
      { property: "og:description", content: "Files in your SIMEX CRM workspace." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),

  component: () => (
    <div>
      <PageHeader title="Files" />
      <PageBody>
        <AssetWorkspace category="file" />
      </PageBody>
    </div>
  ),
});
