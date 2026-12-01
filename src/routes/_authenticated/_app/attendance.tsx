import { createFileRoute } from "@tanstack/react-router";
import { PageHeader, PageBody } from "@/components/crm/app-shell";
import { AttendanceWorkspace } from "@/components/crm/attendance-workspace";
import { attendanceOptions } from "@/lib/feature-data";
export const Route = createFileRoute("/_authenticated/_app/attendance")({
  head: () => ({
    meta: [
      { title: "Attendance · SIMEX CRM" },
      { name: "description", content: "Attendance in your SIMEX CRM workspace." },
      { property: "og:title", content: "Attendance �� SIMEX CRM" },
      { property: "og:description", content: "Attendance in your SIMEX CRM workspace." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context }) => context.queryClient.ensureQueryData(attendanceOptions),
  component: () => (
    <div>
      <PageHeader title="Attendance" />
      <PageBody>
        <AttendanceWorkspace />
      </PageBody>
    </div>
  ),
});
