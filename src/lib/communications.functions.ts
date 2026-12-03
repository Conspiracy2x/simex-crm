import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { canSendFreeform, EMAIL_RE } from "./comm/rules";
import { missingWorkspace, workspaceRpc, type WorkspaceHealth } from "./comm/managed";

type Result = { ok: true; id?: string; info?: string } | { ok: false; error: string };
const fail = (error: string): Result => ({ ok: false, error });
const dbError = (e: { message: string } | null) => (e ? e.message : "Something went wrong");

const uuid = z.string().uuid();

type AuthContext = { supabase: SupabaseClient<Database>; userId: string };

async function activeOrganization({ supabase, userId }: AuthContext) {
  const { data } = await supabase
    .from("profiles")
    .select("organization_id, status")
    .eq("id", userId)
    .maybeSingle();
  return data?.status === "active" ? data.organization_id : null;
}

async function developerOrganization(context: AuthContext) {
  const organization = await activeOrganization(context);
  if (!organization) throw new Error("Developer access is required.");
  const { data } = await context.supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", context.userId)
    .eq("organization_id", organization)
    .maybeSingle();
  if (data?.role !== "developer") throw new Error("Only the Developer can manage communications.");
  return organization;
}

async function requireWorkspace(context: AuthContext) {
  const { data, error } = await workspaceRpc(context.supabase, "comm_workspace_access", undefined);
  if (missingWorkspace(error))
    throw new Error("The company communications database update is required.");
  if (error || !data) throw new Error("Communications access could not be verified.");
  return data;
}

async function whatsappScope(context: AuthContext) {
  const organization = await activeOrganization(context);
  if (!organization) throw new Error("Your CRM membership is inactive.");
  return organization;
}

async function personalWhatsApp(context: AuthContext) {
  const organization = await whatsappScope(context);
  const { data, error } = await context.supabase
    .from("comm_accounts")
    .select("id, settings")
    .eq("channel", "whatsapp")
    .eq("organization_id", organization)
    .eq("owner_id", context.userId)
    .eq("status", "connected")
    .maybeSingle();
  if (error || !data) throw new Error("Connect your office WhatsApp account first.");
  const { loadEmployeeWhatsApp } = await import("./comm/employee-whatsapp.server");
  return {
    id: data.id,
    settings: data.settings,
    credentials: await loadEmployeeWhatsApp(data.id, context.userId),
  };
}
const upload = z.object({
  path: z.string().min(1).max(400),
  name: z.string().min(1).max(200),
  mime: z.string().max(120),
  size: z
    .number()
    .int()
    .min(1)
    .max(20 * 1024 * 1024),
});

export const sendCommMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) =>
    z
      .object({
        conversationId: uuid,
        body: z.string().max(60000),
        subject: z.string().max(400).optional(),
        to: z.array(z.string().regex(EMAIL_RE)).max(50).optional(),
        cc: z.array(z.string().regex(EMAIL_RE)).max(50).optional(),
        bcc: z.array(z.string().regex(EMAIL_RE)).max(50).optional(),
        assetIds: z.array(uuid).max(10).default([]),
        uploads: z.array(upload).max(10).default([]),
        template: z
          .object({
            name: z.string().min(1).max(512),
            language: z.string().min(2).max(15),
            params: z.array(z.string().max(1000)).max(20),
            preview: z.string().max(4000),
          })
          .optional(),
        forward: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<Result> => {
    try {
      await requireWorkspace(context);
    } catch (error) {
      return fail((error as Error).message);
    }
    const { data: conv, error } = await context.supabase
      .from("comm_conversations")
      .select("id, channel, contact_address, subject, last_inbound_at, account_id")
      .eq("id", data.conversationId)
      .maybeSingle();
    if (error || !conv) return fail("Conversation not found");
    const files = data.assetIds.length + data.uploads.length;
    let inReplyTo: string | null = null;
    let references: string[] = [];
    if (conv.channel === "whatsapp") {
      try {
        await whatsappScope(context);
      } catch (error) {
        return fail((error as Error).message);
      }
      if (!data.template && !canSendFreeform(conv.last_inbound_at))
        return fail(
          "More than 24 hours have passed since this customer last wrote. Send an approved template instead.",
        );
      if (files > 1) return fail("Send one file per WhatsApp message");
      if (!data.template && !data.body.trim() && files === 0) return fail("Write a message first");
    } else {
      if (!data.to?.length) return fail("Add at least one recipient");
      if (!data.body.trim() && files === 0) return fail("Write a message first");
      if (!data.forward) {
        const { data: prior } = await context.supabase
          .from("comm_messages")
          .select("provider_message_id, email_references")
          .eq("conversation_id", conv.id)
          .not("provider_message_id", "is", null)
          .order("created_at", { ascending: false })
          .limit(1);
        const last = prior?.[0];
        if (last?.provider_message_id) {
          inReplyTo = last.provider_message_id;
          references = [...(last.email_references ?? []), last.provider_message_id].slice(-15);
        }
      }
    }
    const { data: messageId, error: prepError } = await context.supabase.rpc(
      "comm_prepare_outbound",
      {
        _conversation: conv.id,
        _body: data.template ? data.template.preview : data.body,
        _subject: (data.subject ?? conv.subject ?? "") as string,
        _to: (conv.channel === "email" ? data.to! : [conv.contact_address]) as string[],
        _cc: data.cc ?? [],
        _bcc: data.bcc ?? [],
        _kind: data.template ? "template" : conv.channel === "email" ? "email" : "text",
        _template_name: (data.template?.name ?? null) as string,
        _asset_ids: data.assetIds,
        _uploads: data.uploads,
        _in_reply_to: inReplyTo as string,
        _references: references,
      },
    );
    if (prepError || !messageId) return fail(dbError(prepError));
    if (conv.channel === "whatsapp") {
      const { sendPreparedWhatsApp } = await import("./comm/processing.server");
      const r = await sendPreparedWhatsApp(
        messageId,
        data.template
          ? {
              name: data.template.name,
              language: data.template.language,
              params: data.template.params,
            }
          : null,
      );
      return r.ok ? { ok: true, id: messageId } : fail(r.error);
    }
    const { sendPreparedEmail } = await import("./comm/email.server");
    const r = await sendPreparedEmail(messageId, "simex-crm.local");
    return r.ok ? { ok: true, id: messageId } : fail(r.error);
  });

export const startConversation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) =>
    z
      .object({
        accountId: uuid,
        contact: z.string().min(3).max(320),
        name: z.string().max(200).optional(),
        leadId: uuid.nullable().optional(),
        subject: z.string().max(400).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<Result> => {
    try {
      await requireWorkspace(context);
    } catch (error) {
      return fail((error as Error).message);
    }
    const { data: account } = await context.supabase
      .from("comm_accounts")
      .select("address, channel")
      .eq("id", data.accountId)
      .maybeSingle();
    if (!account) return fail("Account not available");
    const threadKey =
      account.channel === "email"
        ? `<${crypto.randomUUID()}@${account.address.split("@")[1] ?? "simex-crm.local"}>`
        : "";
    const { data: id, error } = await context.supabase.rpc("comm_start_conversation", {
      _account: data.accountId,
      _contact:
        account.channel === "whatsapp"
          ? (await import("./comm/rules")).toWhatsappRecipient(data.contact)
          : data.contact,
      _name: data.name ?? "",
      _lead: (data.leadId ?? null) as string,
      _subject: data.subject ?? "",
      _thread_key: threadKey,
    });
    if (error || !id) return fail(dbError(error));
    return { ok: true, id };
  });

export const connectWhatsApp = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) =>
    z
      .object({
        phone: z
          .string()
          .trim()
          .regex(/^\d{1,32}$/),
        waba: z
          .string()
          .trim()
          .regex(/^\d{1,32}$/),
        token: z.string().trim().min(20).max(4096).regex(/^\S+$/),
        coexistence: z.boolean().default(false),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<Result> => {
    try {
      const organization = await whatsappScope(context);
      await requireWorkspace(context);
      const { verifyEmployeeWhatsApp, encryptEmployeeWhatsApp } =
        await import("./comm/employee-whatsapp.server");
      const account = { phone: data.phone, waba: data.waba, token: data.token };
      const ciphertext = await encryptEmployeeWhatsApp(data.token, {
        ...account,
        organization,
        owner: context.userId,
      });
      const verified = await verifyEmployeeWhatsApp(account);
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: id, error } = await workspaceRpc(supabaseAdmin, "comm_switch_account", {
        _actor: context.userId,
        _channel: "whatsapp",
        _display_name: verified.name,
        _address: verified.address,
        _ciphertext: ciphertext,
        _settings: {
          phone_number_id: data.phone,
          waba_id: data.waba,
          is_on_biz_app: data.coexistence,
          connected_at: new Date().toISOString(),
        },
      });
      if (error || !id) return fail(dbError(error));
      return { ok: true, id };
    } catch (error) {
      return fail(error instanceof Error ? error.message : "WhatsApp connection failed.");
    }
  });

export type WaTemplate = {
  name: string;
  language: string;
  category: string;
  body: string;
  params: number;
  hasHeaderMedia: boolean;
};

export const listWhatsAppTemplates = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ templates: WaTemplate[]; error?: string }> => {
    let office;
    try {
      office = await personalWhatsApp(context);
    } catch (error) {
      return { templates: [], error: (error as Error).message };
    }
    const { waRequest } = await import("./comm/whatsapp.server");
    const { templateParamCount } = await import("./comm/rules");
    const r = await waRequest(
      "/message_templates?fields=name,status,language,category,components&limit=100",
      {},
      office.credentials,
    );
    if (!r.ok) return { templates: [], error: `Templates could not be loaded (${r.status})` };
    const rows = ((r.body as { data?: unknown[] } | null)?.data ?? []) as {
      name: string;
      status: string;
      language: string;
      category: string;
      components?: { type: string; text?: string; format?: string }[];
    }[];
    return {
      templates: rows
        .filter((t) => t.status === "APPROVED")
        .map((t) => {
          const body = t.components?.find((c) => c.type === "BODY")?.text ?? "";
          const header = t.components?.find((c) => c.type === "HEADER");
          return {
            name: t.name,
            language: t.language,
            category: t.category,
            body,
            params: templateParamCount(body),
            hasHeaderMedia: !!header && header.format !== undefined && header.format !== "TEXT",
          };
        })
        .filter((t) => !t.hasHeaderMedia),
    };
  });

export type WaTemplateAdmin = {
  name: string;
  language: string;
  category: string;
  status: string;
  body: string;
  reason: string | null;
};

/** All templates with their Meta review status, for Developers and Admins. */
export const listAllWhatsAppTemplates = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ templates: WaTemplateAdmin[]; error?: string }> => {
    let office;
    try {
      office = await personalWhatsApp(context);
    } catch (error) {
      return { templates: [], error: (error as Error).message };
    }
    const { waRequest } = await import("./comm/whatsapp.server");
    const r = await waRequest(
      "/message_templates?fields=name,status,language,category,components,rejected_reason&limit=200",
      {},
      office.credentials,
    );
    if (!r.ok) return { templates: [], error: `Templates could not be loaded (${r.status})` };
    const rows = ((r.body as { data?: unknown[] } | null)?.data ?? []) as {
      name: string;
      status: string;
      language: string;
      category: string;
      rejected_reason?: string;
      components?: { type: string; text?: string }[];
    }[];
    return {
      templates: rows.map((t) => ({
        name: t.name,
        language: t.language,
        category: t.category,
        status: t.status,
        body: t.components?.find((c) => c.type === "BODY")?.text ?? "",
        reason: t.rejected_reason && t.rejected_reason !== "NONE" ? t.rejected_reason : null,
      })),
    };
  });

export const createWhatsAppTemplate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) =>
    z
      .object({
        name: z.string().regex(/^[a-z0-9_]{1,512}$/),
        language: z.string().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/),
        category: z.enum(["UTILITY", "MARKETING"]),
        body: z.string().min(1).max(1024),
        examples: z.array(z.string().min(1).max(200)).max(20),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<Result> => {
    let office;
    try {
      office = await personalWhatsApp(context);
    } catch (error) {
      return fail((error as Error).message);
    }
    const { templateBodyProblem, templateParamCount } = await import("./comm/rules");
    const problem = templateBodyProblem(data.body);
    if (problem) return fail(problem);
    const n = templateParamCount(data.body);
    if (data.examples.length !== n) return fail(`Give one example for each of the ${n} fields`);
    const { waRequest } = await import("./comm/whatsapp.server");
    const r = await waRequest(
      "/message_templates",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: data.name,
          language: data.language,
          category: data.category,
          components: [
            {
              type: "BODY",
              text: data.body.trim(),
              ...(n ? { example: { body_text: [data.examples] } } : {}),
            },
          ],
        }),
      },
      office.credentials,
    );
    if (!r.ok) {
      const err = (r.body as { error?: { error_user_msg?: string; message?: string } } | null)
        ?.error;
      return fail(
        `WhatsApp did not accept the template (${r.status}): ${err?.error_user_msg ?? err?.message ?? "no details"}`,
      );
    }
    await context.supabase.rpc("comm_log_template_change", {
      _action: "created",
      _name: data.name,
    });
    const status = (r.body as { status?: string } | null)?.status;
    return {
      ok: true,
      info:
        status === "APPROVED"
          ? "Template approved and ready to use"
          : "Template sent to Meta for review. It can be used once approved (up to 48 hours).",
    };
  });

export const deleteWhatsAppTemplate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ name: z.string().regex(/^[a-z0-9_]{1,512}$/) }).parse(d))
  .handler(async ({ data, context }): Promise<Result> => {
    let office;
    try {
      office = await personalWhatsApp(context);
    } catch (error) {
      return fail((error as Error).message);
    }
    const { waRequest } = await import("./comm/whatsapp.server");
    const r = await waRequest(
      `/message_templates?name=${encodeURIComponent(data.name)}`,
      {
        method: "DELETE",
      },
      office.credentials,
    );
    if (!r.ok) {
      const err = (r.body as { error?: { error_user_msg?: string; message?: string } } | null)
        ?.error;
      return fail(
        `WhatsApp did not delete the template (${r.status}): ${err?.error_user_msg ?? err?.message ?? "no details"}`,
      );
    }
    await context.supabase.rpc("comm_log_template_change", {
      _action: "deleted",
      _name: data.name,
    });
    return { ok: true };
  });

export const requestWhatsAppHistory = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<Result> => {
    let acct;
    try {
      acct = await personalWhatsApp(context);
    } catch (error) {
      return fail((error as Error).message);
    }
    if (!(acct.settings as Record<string, unknown> | null)?.["is_on_biz_app"]) {
      return fail("This WhatsApp connection is not configured for phone-app history.");
    }

    const { waRequest } = await import("./comm/whatsapp.server");
    for (const sync_type of ["smb_app_state_sync", "history"]) {
      const r = await waRequest(
        "/smb_app_data",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messaging_product: "whatsapp", sync_type }),
        },
        acct.credentials,
      );
      if (!r.ok)
        return fail(
          `WhatsApp refused the ${sync_type === "history" ? "chat history" : "contacts"} import (${r.status}): ${r.text.slice(0, 200)}`,
        );
    }
    return { ok: true, info: "WhatsApp will start sending past chats within a few minutes." };
  });

const mailbox = z.object({
  address: z.string().regex(EMAIL_RE).max(320),
  displayName: z.string().min(1).max(120),
  password: z.string().min(1).max(500),
  username: z.string().min(1).max(320),
  imapHost: z
    .string()
    .min(3)
    .max(255)
    .regex(/^[a-z0-9.-]+$/i),
  imapPort: z.number().int().min(1).max(65535),
  smtpHost: z
    .string()
    .min(3)
    .max(255)
    .regex(/^[a-z0-9.-]+$/i),
  smtpPort: z.number().int().min(1).max(65535),
  signature: z.string().max(2000).default(""),
});

export const connectMailbox = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => mailbox.parse(d))
  .handler(async ({ data, context }): Promise<Result> => {
    try {
      const organization = await developerOrganization(context);
      await requireWorkspace(context);
      const { openMailbox, syncMailbox } = await import("./comm/email.server");
      const { smtpVerify } = await import("./comm/smtp.server");
      const { encryptMailboxSecret } = await import("./comm/crypto.server");
      const { mailboxBinding, validateMailboxHosts } = await import("./comm/mailbox-config.server");
      const address = data.address.trim().toLowerCase();
      const settings = {
        imap_host: data.imapHost.toLowerCase(),
        imap_port: data.imapPort,
        smtp_host: data.smtpHost.toLowerCase(),
        smtp_port: data.smtpPort,
        username: data.username.trim(),
        signature: data.signature.trim(),
      };
      validateMailboxHosts(
        settings.imap_host,
        settings.imap_port,
        settings.smtp_host,
        settings.smtp_port,
      );
      const binding = mailboxBinding(organization, null, address, settings);
      const ciphertext = await encryptMailboxSecret(data.password, binding);
      try {
        const imap = await openMailbox(settings, data.password);
        await imap.logout();
        await smtpVerify({
          host: settings.smtp_host,
          port: settings.smtp_port,
          secure: data.smtpPort === 465,
          user: settings.username,
          pass: data.password,
        });
      } catch (e) {
        return fail((e as Error).message);
      }
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: id, error } = await workspaceRpc(supabaseAdmin, "comm_switch_account", {
        _actor: context.userId,
        _channel: "email",
        _display_name: data.displayName.trim(),
        _address: address,
        _settings: settings,
        _ciphertext: ciphertext,
      });
      if (error || !id) return fail(dbError(error));
      try {
        const r = await syncMailbox(id, Date.now() + 20000);
        return {
          ok: true,
          id,
          info: `Connected. Imported ${r.imported} recent email${r.imported === 1 ? "" : "s"}.`,
        };
      } catch (e) {
        return {
          ok: true,
          id,
          info: `Connected, but the first sync failed: ${(e as Error).message}`,
        };
      }
    } catch (error) {
      return fail(error instanceof Error ? error.message : "Mailbox connection failed. Try again.");
    }
  });

export const updateMailboxSignature = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) =>
    z.object({ accountId: uuid, signature: z.string().max(2000) }).parse(d),
  )
  .handler(async ({ data, context }): Promise<Result> => {
    try {
      const organization = await developerOrganization(context);
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: a } = await supabaseAdmin
        .from("comm_accounts")
        .select("id, settings")
        .eq("id", data.accountId)
        .eq("organization_id", organization)
        .eq("channel", "email")
        .is("owner_id", null)
        .maybeSingle();
      if (!a) return fail("Company mailbox not found.");
      const settings = {
        ...((a.settings ?? {}) as Record<string, string | number | null>),
        signature: data.signature.trim(),
      };
      // Avoid overwriting a concurrent reconnect or mailbox settings refresh.
      const { data: updated, error } = await supabaseAdmin
        .from("comm_accounts")
        .update({ settings })
        .eq("id", a.id)
        .eq("organization_id", organization)
        .filter("settings", "eq", JSON.stringify(a.settings))
        .select("id")
        .maybeSingle();
      return error || !updated
        ? fail("The mailbox changed. Reload it before editing its signature.")
        : { ok: true };
    } catch (error) {
      return fail((error as Error).message);
    }
  });

/** Runs an on-demand sync of the company mailbox visible through RLS. */
export const refreshCommunications = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ mail: z.boolean().default(true) }).parse(d ?? {}))
  .handler(
    async ({
      data,
      context,
    }): Promise<{
      imported: number;
      errors: string[];
      state: "current" | "partial" | "busy" | "disconnected" | "failed";
    }> => {
      const deadline = Date.now() + 25000;
      const errors: string[] = [];
      let imported = 0;
      const organization = await activeOrganization(context);
      let state: "current" | "partial" | "busy" | "disconnected" | "failed" = "disconnected";
      if (!organization) return { imported, errors: ["Not allowed"], state: "failed" };
      if (data.mail) {
        const { data: boxes, error: listError } = await context.supabase
          .from("comm_accounts")
          .select("id, address")
          .eq("channel", "email")
          .eq("organization_id", organization)
          .is("owner_id", null)
          .eq("status", "connected");
        if (listError)
          return {
            imported,
            errors: ["The company mailbox status could not be read."],
            state: "failed",
          };
        const { syncMailbox } = await import("./comm/email.server");
        for (const b of boxes ?? []) {
          if (Date.now() > deadline) break;
          try {
            const result = await syncMailbox(b.id, deadline);
            imported += result.imported;
            state = result.skipped ? "busy" : result.partial ? "partial" : "current";
          } catch {
            state = "failed";
            errors.push(
              "The company mailbox could not sync. Ask the Developer to check integration health.",
            );
          }
        }
      }
      return { imported, errors, state };
    },
  );

export const communicationsReadiness = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ health: WorkspaceHealth; missing: string[] }> => {
    await developerOrganization(context);
    const { data, error } = await workspaceRpc(
      context.supabase,
      "comm_workspace_health",
      undefined,
    );
    if (missingWorkspace(error))
      throw new Error("Apply the Communications stabilization migration to view readiness.");
    if (error || !data) throw new Error("Integration readiness could not be loaded.");
    const required = [
      "SUPABASE_URL",
      "SUPABASE_PUBLISHABLE_KEY",
      "SUPABASE_SERVICE_ROLE_KEY",
      "META_WHATSAPP_APP_ID",
      "META_WHATSAPP_APP_SECRET",
      "META_WHATSAPP_VERIFY_TOKEN",
      "META_WHATSAPP_API_VERSION",
      "COMM_MAILBOX_ENCRYPTION_KEY",
      "CRON_SECRET",
    ];
    const missing = required.filter((name) => !process.env[name]?.trim());
    const key = process.env["COMM_MAILBOX_ENCRYPTION_KEY"]?.trim() ?? "";
    const cron = process.env["CRON_SECRET"] ?? "";
    if (key && !/^[A-Za-z0-9_-]{43}$/.test(key))
      missing.push("COMM_MAILBOX_ENCRYPTION_KEY (invalid format)");
    if (cron.trim() && cron.length < 32) missing.push("CRON_SECRET (fewer than 32 characters)");
    return { health: data, missing };
  });
