import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/integrations/supabase/types";

export type AccessLevel = "none" | "view" | "full";
export type CommChannel = "email" | "whatsapp";
export type TargetKind = "lead" | "conversation";
export type ChannelAccess = Record<CommChannel, AccessLevel>;
export type EmployeeAccess = ChannelAccess & { employeeId: string; name: string };
export type TargetPreferences = { assignees: string[]; allowed: string[]; restricted: boolean };
export type InboxMetadata = Record<
  string,
  {
    assigned: boolean;
    hasAssignment: boolean;
    followUp: string | null;
    canReply: boolean;
    needsReply: boolean;
    inbox: boolean;
    account: ConversationAccount;
  }
>;
export type LeadContact = { channel: CommChannel; address: string };
export type ConversationAccount = {
  name: string;
  address: string;
  employee: string | null;
  status: string;
};
export type EmployeeWhatsAppStatus = { employeeId: string; name: string; status: string };
export type ReusableReply = { id: string; title: string; body: string };
export type ResponsePerformance = {
  employeeId: string;
  name: string;
  sent: number;
  failed: number;
  avgSeconds: number | null;
};

// These RPCs are defined in the reviewed workspace SQL. Regenerate Supabase types after migration.
type WorkspaceRPCs = {
  comm_workspace_access: [undefined, ChannelAccess];
  comm_employee_access: [undefined, EmployeeAccess[]];
  comm_set_employee_access: [
    { _employee: string; _channel: CommChannel; _level: AccessLevel },
    null,
  ];
  comm_target_preferences: [{ _kind: TargetKind; _target: string }, TargetPreferences];
  comm_edit_target: [
    {
      _kind: TargetKind;
      _target: string;
      _assignees: string[];
      _allowed: string[];
      _restricted: boolean;
    },
    null,
  ];
  comm_inbox_metadata: [{ _ids: string[] }, InboxMetadata];
  comm_lead_contacts: [{ _lead: string }, LeadContact[]];
  comm_save_lead_contacts: [{ _lead: string; _entries: LeadContact[] }, null];
  comm_employee_whatsapp_status: [undefined, EmployeeWhatsAppStatus[]];
  comm_replies: [undefined, ReusableReply[]];
  comm_edit_reply: [{ _id: string | null; _title: string; _body: string; _delete: boolean }, null];
  comm_response_performance: [undefined, ResponsePerformance[]];
  comm_record_account_status: [
    {
      _account: string;
      _delivery: string;
      _idx: number;
      _pid: string;
      _status: string;
      _ts: string | null;
      _errors: Json;
      _recipient: string | null;
    },
    null,
  ];
  comm_switch_account: [
    {
      _actor: string;
      _channel: CommChannel;
      _display_name: string;
      _address: string;
      _settings: Json;
      _ciphertext?: string;
    },
    string,
  ];
};

export function workspaceRpc<Name extends keyof WorkspaceRPCs>(
  client: SupabaseClient<Database>,
  name: Name,
  args: WorkspaceRPCs[Name][0],
) {
  type Response = {
    data: WorkspaceRPCs[Name][1] | null;
    error: { code?: string; message: string } | null;
  };
  const rpc = client.rpc as unknown as (
    this: SupabaseClient<Database>,
    name: Name,
    args: WorkspaceRPCs[Name][0],
  ) => PromiseLike<Response>;
  return rpc.call(client, name, args);
}

export const missingWorkspace = (error: { code?: string } | null) =>
  error?.code === "PGRST202" || error?.code === "42883";
