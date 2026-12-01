import type { SupabaseClient } from "@supabase/supabase-js";

/** Communication access, matching, privacy and delivery reconciliation against the real database. */
export async function runCommunicationChecks({
  privileged, admin, manager, emp1, emp2, emp3, emp1Id, emp2Id, organizationId, tag, check,
}: {
  privileged: SupabaseClient;
  admin: SupabaseClient;
  manager: SupabaseClient;
  emp1: SupabaseClient;
  emp2: SupabaseClient;
  emp3: SupabaseClient;
  emp1Id: string;
  emp2Id: string;
  organizationId: string;
  tag: string;
  check: (condition: boolean, message: string) => void;
}) {
  const accountIds: string[] = [];
  const leadIds: string[] = [];
  const digits = String(Date.now()).slice(-8);
  const phone = `0171${digits.slice(0, 7)}`;
  const email = `client-${tag}@example.com`;
  const sees = async (c: SupabaseClient, conv: string) =>
    ((await c.from("comm_conversations").select("id").eq("id", conv)).data ?? []).length === 1;
  try {
    check(
      (await emp1.rpc("comm_register_account", { _channel: "whatsapp", _display_name: "x", _address: `99${digits}`, _settings: {} })).error?.code === "42501",
      "employee cannot connect WhatsApp",
    );
    const wa = await privileged.from("comm_accounts").insert({
      organization_id: organizationId, channel: "whatsapp", display_name: `WA ${tag}`, address: `99${digits}`,
      settings: { phone_number_id: `e2e-${tag}` },
    }).select("id").single();
    if (wa.error) throw wa.error;
    accountIds.push(wa.data.id);
    const l = await emp1.from("leads").insert({ name: `[TEST] Comm ${tag}`, phone, email, organization_id: organizationId }).select("id").single();
    if (l.error) throw l.error;
    leadIds.push(l.data.id);
    const l3 = await emp3.from("leads").insert({ name: `[TEST] Other ${tag}`, organization_id: organizationId }).select("id").single();
    if (l3.error) throw l3.error;
    leadIds.push(l3.data.id);

    const inbound = await privileged.rpc("comm_ingest", {
      _account: wa.data.id,
      _m: { direction: "inbound", provider_message_id: `wamid.in.${tag}`, contact_address: `880${phone.slice(1)}`, body: "Hello", kind: "text", provider_timestamp: new Date().toISOString() },
    });
    const conv = (inbound.data as { conversation_id: string }).conversation_id;
    const { data: c1 } = await privileged.from("comm_conversations").select("lead_id, lead_match").eq("id", conv).single();
    check(c1?.lead_id === l.data.id && c1?.lead_match === "auto", "WhatsApp number matches the lead automatically");
    const again = await privileged.rpc("comm_ingest", { _account: wa.data.id, _m: { direction: "inbound", provider_message_id: `wamid.in.${tag}`, contact_address: `880${phone.slice(1)}`, body: "Hello" } });
    check((again.data as { created: boolean }).created === false, "a repeated delivery does not duplicate the message");
    check(await sees(emp1, conv), "lead's creator sees the matched conversation");
    check(await sees(manager, conv), "team manager sees the matched conversation");
    check(await sees(admin, conv), "admin sees the matched conversation");
    check(!(await sees(emp3, conv)), "other-team employee cannot see the conversation");
    check(((await emp3.from("comm_messages").select("id").eq("conversation_id", conv)).data ?? []).length === 0, "other-team employee cannot read its messages");

    const stranger = await privileged.rpc("comm_ingest", {
      _account: wa.data.id,
      _m: { direction: "inbound", provider_message_id: `wamid.s.${tag}`, contact_address: `4479${digits}`, body: "Hi", kind: "text" },
    });
    const sConv = (stranger.data as { conversation_id: string }).conversation_id;
    check(!(await sees(emp1, sConv)) && !(await sees(manager, sConv)) && (await sees(admin, sConv)), "unmatched contact is visible to admins only");
    check((await emp1.rpc("comm_assign", { _conversation: sConv, _user: emp1Id })).error?.code === "42501", "employee cannot assign conversations");
    check(!(await admin.rpc("comm_assign", { _conversation: sConv, _user: emp2Id })).error, "admin assigns a conversation");
    check((await sees(emp2, sConv)) && (await sees(manager, sConv)) && !(await sees(emp3, sConv)), "assignee and their manager now see it");
    check(((await emp2.from("notifications").select("id").eq("entity_id", sConv)).data ?? []).length >= 1, "assignee is notified");
    check((await emp1.rpc("comm_link_lead", { _conversation: conv, _lead: l3.data.id })).error?.code === "42501", "cannot link a conversation to a lead you cannot see");

    check((await emp3.rpc("comm_prepare_outbound", {
      _conversation: conv, _body: "x", _subject: "", _to: [], _cc: [], _bcc: [], _kind: "text", _template_name: null, _asset_ids: [], _uploads: [], _in_reply_to: null, _references: [],
    })).error?.code === "42501", "other-team employee cannot reply");
    const prep = await emp1.rpc("comm_prepare_outbound", {
      _conversation: conv, _body: "Reply", _subject: "", _to: null, _cc: [], _bcc: [], _kind: "text", _template_name: null, _asset_ids: [], _uploads: [], _in_reply_to: null, _references: [],
    });
    check(!prep.error && !!prep.data, `lead contributor prepares a reply ${prep.error?.message ?? ""}`);
    const wamid = `wamid.out.${tag}`;
    await privileged.rpc("comm_record_status", { _delivery: `d1-${tag}`, _idx: 0, _pid: wamid, _status: "read", _ts: new Date().toISOString(), _errors: null, _recipient: null });
    await privileged.rpc("comm_mark_outbound", { _message: prep.data, _provider_id: wamid, _ok: true, _error: null });
    const m1 = await privileged.from("comm_messages").select("status, status_times").eq("id", prep.data).single();
    check(m1.data?.status === "read", "a read receipt that arrived before the send result is applied");
    await privileged.rpc("comm_record_status", { _delivery: `d2-${tag}`, _idx: 0, _pid: wamid, _status: "sent", _ts: new Date(Date.now() - 60000).toISOString(), _errors: null, _recipient: null });
    const m2 = await privileged.from("comm_messages").select("status").eq("id", prep.data).single();
    check(m2.data?.status === "read", "an older sent callback does not overwrite read");
    check(!!(await emp1.from("comm_messages").insert({ organization_id: organizationId, conversation_id: conv, account_id: wa.data.id, direction: "outbound", status: "sent" })).error, "messages cannot be written directly");

    const box = await privileged.from("comm_accounts").insert({
      organization_id: organizationId, channel: "email", owner_id: emp1Id, display_name: "Emp1", address: `emp1-${tag}@simex.test`,
    }).select("id").single();
    if (box.error) throw box.error;
    accountIds.push(box.data.id);
    await privileged.from("comm_account_secrets").insert({ account_id: box.data.id, ciphertext: "v1:test" });
    check(((await admin.from("comm_account_secrets").select("account_id")).data ?? []).length === 0, "nobody can read stored mailbox passwords");
    const mail = await privileged.rpc("comm_ingest", {
      _account: box.data.id,
      _m: { direction: "inbound", provider_message_id: `<m1-${tag}@x>`, contact_address: `private-${tag}@example.com`, subject: "Personal", body: "Private", kind: "email" },
    });
    const mConv = (mail.data as { conversation_id: string }).conversation_id;
    check((await sees(emp1, mConv)) && !(await sees(admin, mConv)) && !(await sees(manager, mConv)), "unlinked email stays private to the mailbox owner");
    const reply = await privileged.rpc("comm_ingest", {
      _account: box.data.id,
      _m: { direction: "inbound", provider_message_id: `<m2-${tag}@x>`, contact_address: `private-${tag}@example.com`, subject: "Re: Personal", in_reply_to: `<m1-${tag}@x>`, references: [`<m1-${tag}@x>`], body: "More", kind: "email" },
    });
    check((reply.data as { conversation_id: string }).conversation_id === mConv, "email replies join the same thread");
    check(!(await emp1.rpc("comm_link_lead", { _conversation: mConv, _lead: l.data.id })).error, "mailbox owner links the thread to a lead");
    check((await sees(admin, mConv)) && (await sees(manager, mConv)) && !(await sees(emp3, mConv)), "linked email is shared with people who can see the lead");
    check((await admin.rpc("comm_prepare_outbound", {
      _conversation: mConv, _body: "x", _subject: "", _to: ["a@b.co"], _cc: [], _bcc: [], _kind: "email", _template_name: null, _asset_ids: [], _uploads: [], _in_reply_to: null, _references: [],
    })).error?.code === "42501", "only the mailbox owner can send from it");
    const matched = await privileged.rpc("comm_ingest", {
      _account: box.data.id,
      _m: { direction: "inbound", provider_message_id: `<m3-${tag}@x>`, contact_address: email.toUpperCase(), subject: "Quote", body: "Hi", kind: "email" },
    });
    const { data: c3 } = await privileged.from("comm_conversations").select("lead_id").eq("id", (matched.data as { conversation_id: string }).conversation_id).single();
    check(c3?.lead_id === l.data.id, "email address matches the lead automatically");
    check(((await admin.from("audit_logs").select("id").eq("entity_id", mConv).eq("action", "communication.link")).data ?? []).length === 1, "linking is audited");
  } finally {
    if (accountIds.length) await privileged.from("comm_accounts").delete().in("id", accountIds);
    if (leadIds.length) {
      await privileged.from("notifications").delete().in("entity_id", leadIds);
      await privileged.from("leads").delete().in("id", leadIds);
    }
    await privileged.from("comm_status_updates").delete().like("delivery_id", `%-${tag}`);
  }
}
