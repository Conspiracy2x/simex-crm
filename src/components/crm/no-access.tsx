import { ShieldOff } from "lucide-react";
import { Empty } from "./common";
export function NoAccess() {
  return (
    <div className="p-6">
      <Empty
        icon={ShieldOff}
        title="You don't have access to this page"
        description="Ask an Developer or Admin if you need it."
      />
    </div>
  );
}
