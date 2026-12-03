import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageBody, PageHeader } from "@/components/crm/app-shell";
import { CommunicationSettings } from "@/components/comm/settings";

export const Route = createFileRoute("/_authenticated/_app/communications/settings")({
  head: () => ({
    meta: [
      { title: "Communication settings · SIMEX CRM" },
      {
        name: "description",
        content: "Connect WhatsApp Business and work mailboxes to SIMEX CRM.",
      },
      { property: "og:title", content: "Communication settings · SIMEX CRM" },
      {
        property: "og:description",
        content: "Connect WhatsApp Business and work mailboxes to SIMEX CRM.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => (
    <div>
      <PageHeader
        title="Communication settings"
        description="Connection status, synchronization and setup for WhatsApp and email."
        actions={
          <Button variant="outline" asChild>
            <Link to="/communications">
              <ArrowLeft /> Back to inbox
            </Link>
          </Button>
        }
      />
      <PageBody>
        <CommunicationSettings />
      </PageBody>
    </div>
  ),
});
