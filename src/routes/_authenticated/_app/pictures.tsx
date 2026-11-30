import { createFileRoute } from "@tanstack/react-router";
import { PageHeader, PageBody } from "@/components/crm/app-shell";
import { AssetWorkspace } from "@/components/crm/asset-workspace";

export const Route = createFileRoute("/_authenticated/_app/pictures")({
  head: () => ({
    meta: [
      { title: "Pictures · SIMEX CRM" },
      { name: "description", content: "Pictures in your SIMEX CRM workspace." },
      { property: "og:title", content: "Pictures · SIMEX CRM" },
      { property: "og:description", content: "Pictures in your SIMEX CRM workspace." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),

  component: () => (
    <div>
      <PageHeader title="Pictures" />
      <PageBody>
        <AssetWorkspace category="picture" />
      </PageBody>
    </div>
  ),
});
