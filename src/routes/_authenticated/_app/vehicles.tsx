import { createFileRoute } from "@tanstack/react-router";
import { PageBody, PageHeader } from "@/components/crm/app-shell";
import { VehicleWorkspace } from "@/components/crm/vehicle-workspace";

export const Route = createFileRoute("/_authenticated/_app/vehicles")({
  head: () => ({ meta: [{ title: "Vehicles · SIMEX CRM" }] }),
  component: () => (
    <>
      <PageHeader title="Vehicles" />
      <PageBody>
        <VehicleWorkspace />
      </PageBody>
    </>
  ),
});
