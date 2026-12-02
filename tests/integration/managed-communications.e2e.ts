import type { SupabaseClient } from "@supabase/supabase-js";

/** This suite uses an isolated organization created by permissions.e2e.ts and never contacts a provider. */
export async function runManagedCommunicationChecks({
  privileged,
  developer,
  admin,
  emp1,
  emp2,
  emp1Id,
  emp2Id,
  organizationId,
  tag,
  check,
}: {
  privileged: SupabaseClient;
  developer: SupabaseClient;
  admin: SupabaseClient;
  emp1: SupabaseClient;
  emp2: SupabaseClient;
  emp1Id: string;
  emp2Id: string;
  organizationId: string;
  tag: string;
  check: (passed: boolean, label: string) => void;
}) {
  const developerId = (await developer.auth.getUser()).data.user?.id;
  if (!developerId) throw new Error("Managed workspace fixture requires a Developer");
  const accounts: string[] = [];
  const threads: string[] = [];
  const address = `company-${tag}@example.invalid`;
  const contact = `client-${tag}@example.invalid`;
  async function connect(mail: string) {
    const result = await privileged.rpc("comm_switch_account", {
      _actor: developerId,
      _channel: "email",
      _display_name: "Test company",
      _address: mail,
      _settings: {},
      _ciphertext: "v3:fixture-no-provider",
    });
    if (result.error || typeof result.data !== "string")
      throw new Error(result.error?.message ?? "Account unavailable");
    accounts.push(result.data);
    return result.data;
  }
  async function grant(user: string, level: string) {
    const { error } = await developer.rpc("comm_set_employee_access", {
      _employee: user,
      _channel: "email",
      _level: level,
    });
    if (error) throw error;
  }
  try {
    const account = await connect(address);
    check(
      !!(await admin.rpc("comm_disconnect_account", { _account: account })).error,
      "Admin cannot disconnect a managed company account",
    );
    check(
      !!(
        await emp1.rpc("comm_register_account", {
          _channel: "email",
          _display_name: "Personal",
          _address: contact,
          _settings: {},
        })
      ).error,
      "Employee cannot register a personal sender",
    );
    await grant(emp1Id, "full");
    await grant(emp2Id, "view");
    const thread = await emp1.rpc("comm_start_conversation", {
      _account: account,
      _contact: contact,
      _name: "Client",
      _lead: null,
      _subject: "Quote",
      _thread_key: `<${tag}@example.invalid>`,
    });
    if (thread.error || typeof thread.data !== "string")
      throw new Error(thread.error?.message ?? "Thread unavailable");
    threads.push(thread.data);
    const message = {
      _conversation: thread.data,
      _body: "Company reply",
      _subject: "Quote",
      _to: [contact],
      _cc: [],
      _bcc: [],
      _kind: "email",
      _template_name: null,
      _asset_ids: [],
      _uploads: [],
      _in_reply_to: null,
      _references: [],
    };
    const sent = await emp1.rpc("comm_prepare_outbound", message);
    const actor = await privileged
      .from("comm_messages")
      .select("sender_id")
      .eq("id", sent.data)
      .maybeSingle();
    check(
      !sent.error && actor.data?.sender_id === emp1Id,
      "Company outbound message records the real employee",
    );
    check(
      !!(await emp1.rpc("comm_prepare_outbound", message)).error,
      "An identical reply is blocked",
    );
    check(!!(await emp2.rpc("comm_prepare_outbound", message)).error, "View Only cannot reply");
    check(
      !!(await emp2.from("comm_conversations").select("id").eq("id", thread.data).maybeSingle())
        .data,
      "View Only can read",
    );
    const { error: ruleError } = await developer.rpc("comm_edit_target", {
      _kind: "conversation",
      _target: thread.data,
      _assignees: [emp1Id, emp2Id],
      _restricted: true,
      _allowed: [emp1Id],
    });
    check(
      !ruleError,
      "Developer can assign a thread to multiple employees and set a separate allowlist",
    );
    check(
      !(await emp2.from("comm_conversations").select("id").eq("id", thread.data).maybeSingle())
        .data,
      "An assigned employee outside the allowlist cannot read",
    );
    const nextAccount = await connect(`replacement-${tag}@example.invalid`);
    check(nextAccount !== account, "Switching creates a separate sender history");
    check(
      (await privileged.from("comm_accounts").select("status").eq("id", account).single()).data
        ?.status === "disconnected",
      "Switching retires the old sender",
    );
    check(
      !!(await emp1.from("comm_conversations").select("id").eq("id", thread.data).maybeSingle())
        .data,
      "Retired history remains readable when authorized",
    );
    await grant(emp1Id, "none");
    check(
      !(await emp1.from("comm_conversations").select("id").eq("id", thread.data).maybeSingle())
        .data,
      "Channel revocation hides prior conversations",
    );
    check(
      !(await emp1.from("comm_account_secrets").select("account_id").eq("account_id", nextAccount))
        .data?.length,
      "Ciphertext is not readable by staff",
    );
  } finally {
    if (threads.length)
      await privileged
        .from("notifications")
        .delete()
        .eq("organization_id", organizationId)
        .in("entity_id", threads);
    if (accounts.length)
      await privileged
        .from("comm_accounts")
        .delete()
        .eq("organization_id", organizationId)
        .in("id", accounts);
  }
}
