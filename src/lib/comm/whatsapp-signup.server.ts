import { createHmac } from "node:crypto";
import { z } from "zod";
import { waRequest } from "./whatsapp.server";
import { type EmployeeMeta } from "./meta-whatsapp.server";
import type {
  SignupCheck,
  SignupTrace,
  WhatsAppSignupConfig,
  WhatsAppSignupInput,
} from "./whatsapp-signup";

const id = z.string().regex(/^\d{1,32}$/);
const numberFields = "id,display_phone_number,verified_name,platform_type,status,is_on_biz_app";
const messagesPermission = "whatsapp_business_messaging";
const managementPermission = "whatsapp_business_management";

const settings = {
  META_WHATSAPP_APP_ID: /^\d{1,32}$/,
  META_WHATSAPP_SIGNUP_CONFIG_ID: /^\d{1,32}$/,
  META_WHATSAPP_API_VERSION: /^v\d+\.0$/,
  META_WHATSAPP_APP_SECRET: /^\S+$/,
  META_WHATSAPP_VERIFY_TOKEN: /^\S+$/,
  COMM_MAILBOX_ENCRYPTION_KEY: /^[\w-]{43}$/,
  META_WHATSAPP_WEBHOOK_URL: /^https:\/\/[^\s]+$/,
};

const env = (name: keyof typeof settings) => process.env[name]?.trim() ?? "";

function validWebhookUrl(value: string) {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === "/api/public/whatsapp/webhook"
    );
  } catch {
    return false;
  }
}

export function signupConfigurationIssues() {
  return Object.entries(settings).flatMap(([key, pattern]) => {
    const value = env(key as keyof typeof settings);
    if (!value) return [key];
    if (!pattern.test(value) || (key === "META_WHATSAPP_WEBHOOK_URL" && !validWebhookUrl(value)))
      return [`${key} (invalid format)`];
    return [];
  });
}

export function publicSignupConfig(): WhatsAppSignupConfig | null {
  if (signupConfigurationIssues().length) return null;
  return {
    appId: env("META_WHATSAPP_APP_ID"),
    configId: env("META_WHATSAPP_SIGNUP_CONFIG_ID"),
    version: env("META_WHATSAPP_API_VERSION"),
  };
}

function appToken(app: WhatsAppSignupConfig) {
  return `${app.appId}|${env("META_WHATSAPP_APP_SECRET")}`;
}

type GraphDiagnostic =
  | { kind: "http"; status: number; code?: number; subcode?: number }
  | { kind: "timeout" | "network" | "response" };

const graphErrorBody = z.object({
  error: z.object({
    code: z.number().int().optional(),
    error_subcode: z.number().int().optional(),
  }),
});

async function graph(
  app: WhatsAppSignupConfig,
  path: string,
  params: Record<string, string>,
  token?: string,
  diagnose?: (issue: GraphDiagnostic) => void,
) {
  const url = new URL(`https://graph.facebook.com/${app.version}/${path}`);
  url.search = new URLSearchParams(params).toString();
  try {
    const result = await fetch(url, {
      cache: "no-store",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    const body: unknown = await result.json().catch(() => null);
    if (result.ok) return body;
    const failure = graphErrorBody.safeParse(body);
    diagnose?.({
      kind: "http",
      status: result.status,
      ...(failure.data?.error.code !== undefined && { code: failure.data.error.code }),
      ...(failure.data?.error.error_subcode !== undefined && {
        subcode: failure.data.error.error_subcode,
      }),
    });
  } catch (error) {
    // Transport errors can contain the exchange URL and must never be forwarded.
    diagnose?.({
      kind: error instanceof Error && error.name === "TimeoutError" ? "timeout" : "network",
    });
  }
  return null;
}

const appSubscriptions = z.object({
  data: z.array(z.unknown()),
});

const appSubscription = z.object({
  object: z.string(),
  active: z.boolean().optional(),
  callback_url: z.string(),
  fields: z.array(z.union([z.string(), z.object({ name: z.string() })])),
});

export async function metaWebhookHealth(app: WhatsAppSignupConfig) {
  let diagnostic: GraphDiagnostic | undefined;
  const result = appSubscriptions.safeParse(
    await graph(app, `${app.appId}/subscriptions`, {}, appToken(app), (issue) => {
      diagnostic = issue;
    }),
  );
  if (!result.success)
    return {
      state: "unverified" as const,
      missing: [],
      diagnostic: diagnostic ?? { kind: "response" as const },
    };
  const subscription = result.data.data
    .map((row) => appSubscription.safeParse(row))
    .find(
      (row) =>
        row.success &&
        row.data.object === "whatsapp_business_account" &&
        row.data.active === true &&
        row.data.callback_url === env("META_WHATSAPP_WEBHOOK_URL"),
    )?.data;
  if (!subscription) return { state: "callback" as const, missing: [] };
  const available = new Set(
    subscription.fields.map((field) => (typeof field === "string" ? field : field.name)),
  );
  const missing = [
    "messages",
    "account_update",
    "smb_message_echoes",
    "smb_app_state_sync",
    "history",
  ].filter((field) => !available.has(field));
  return { state: "verified" as const, missing };
}

const debugData = z.object({
  data: z.object({
    app_id: id,
    is_valid: z.boolean(),
    type: z.string().optional(),
    expires_at: z.number().int().nonnegative().optional(),
    data_access_expires_at: z.number().int().nonnegative().optional(),
    scopes: z.array(z.string()),
    granular_scopes: z
      .array(
        z.object({
          scope: z.string(),
          target_ids: z
            .array(
              z.union([
                id,
                z.number().int().positive().max(Number.MAX_SAFE_INTEGER).transform(String),
              ]),
            )
            .optional(),
        }),
      )
      .default([]),
  }),
});

const numberInfo = z.object({
  id,
  display_phone_number: z.string(),
  verified_name: z.string().optional(),
  platform_type: z.string().optional(),
  status: z.string().optional(),
  is_on_biz_app: z.boolean().optional(),
});

async function phoneInfo(account: EmployeeMeta) {
  const reply = await waRequest(`/phone_number?fields=${numberFields}`, {}, account);
  const parsed = numberInfo.safeParse(reply.body);
  if (!reply.ok || !parsed.success || parsed.data.id !== account.phone) {
    throw new WhatsAppSignupError("Meta could not verify the selected office number.", "ownership");
  }
  return parsed.data;
}

export class WhatsAppSignupError extends Error {
  constructor(
    message: string,
    public readonly stage?: SignupCheck,
  ) {
    super(message);
  }
}

const numberPage = z.object({
  data: z.array(z.object({ id })),
  paging: z
    .object({
      next: z.string().optional(),
      cursors: z.object({ after: z.string().min(1).max(4096).optional() }).optional(),
    })
    .optional(),
});

async function resolvePhone(account: EmployeeMeta, selected?: string) {
  const numbers = new Set<string>();
  const cursors = new Set<string>();
  let after: string | undefined;
  for (let page = 0; page < 5; page++) {
    const query = new URLSearchParams({ fields: "id", limit: "100" });
    if (after) query.set("after", after);
    // Use the cursor only, and keep every request on the known Graph edge.
    const reply = await waRequest(
      `/phone_numbers?${query}`,
      { signal: AbortSignal.timeout(8000) },
      account,
    );
    const result = numberPage.safeParse(reply.body);
    if (!reply.ok || !result.success) {
      throw new WhatsAppSignupError(
        "Meta could not list phone numbers on the selected office account.",
        "phone",
      );
    }
    for (const number of result.data.data) numbers.add(number.id);
    if (selected && numbers.has(selected)) return selected;
    if (!selected && numbers.size > 1) break;
    if (!result.data.paging?.next) {
      if (!selected && numbers.size === 1) return [...numbers][0]!;
      break;
    }
    after = result.data.paging.cursors?.after;
    if (!after || cursors.has(after)) break;
    cursors.add(after);
  }
  throw new WhatsAppSignupError(
    "Meta could not verify one selected office number on this account. Reconnect and choose that number in Meta.",
    "phone",
  );
}

export async function authorizeWhatsAppSignup(
  input: WhatsAppSignupInput,
  app: WhatsAppSignupConfig,
  onCodeExchanged?: () => void,
  trace?: SignupTrace,
) {
  const exchange = z.object({ access_token: z.string().min(1).max(8192).regex(/^\S+$/) }).safeParse(
    await graph(app, "oauth/access_token", {
      client_id: app.appId,
      client_secret: env("META_WHATSAPP_APP_SECRET"),
      code: input.code,
    }),
  );
  if (!exchange.success) {
    throw new WhatsAppSignupError(
      "Meta could not exchange this authorization. Reopen Connect WhatsApp and finish in one attempt.",
    );
  }
  onCodeExchanged?.();
  const token = exchange.data.access_token;
  const debug = debugData.safeParse(
    await graph(app, "debug_token", { input_token: token }, appToken(app)),
  );
  if (!debug.success) {
    throw new WhatsAppSignupError(
      "Meta returned an unexpected token verification response. Ask a Developer to check integration readiness.",
      "token",
    );
  }
  const details = debug.data.data;
  if (trace) {
    if (details.type) {
      trace.tokenType =
        details.type === "USER" || details.type === "SYSTEM_USER" || details.type === "BUSINESS"
          ? details.type
          : "OTHER";
    }
    trace.selectedCount = new Set(input.wabas).size;
    trace.phoneHint = input.phone !== undefined;
  }
  if (!details.is_valid || details.app_id !== app.appId) {
    throw new WhatsAppSignupError(
      "Meta authorization is invalid for the SIMEX app. Reconnect to obtain a new authorization.",
      "token",
    );
  }
  const expiries = [details.expires_at, details.data_access_expires_at].filter(
    (value): value is number => !!value,
  );
  const expiry = expiries.length ? Math.min(...expiries) : null;
  if (expiry !== null && expiry <= Date.now() / 1000) {
    throw new WhatsAppSignupError(
      "Meta authorization expired. Reconnect the office number.",
      "token",
    );
  }
  trace?.passed.push("token");
  if (
    ![managementPermission, messagesPermission].every((scope) => details.scopes.includes(scope))
  ) {
    throw new WhatsAppSignupError(
      "Meta did not grant both required WhatsApp permissions. Reconnect and grant management and messaging.",
      "permissions",
    );
  }
  trace?.passed.push("permissions");

  function restriction(scope: string) {
    const explicit = details.granular_scopes.flatMap((grant) =>
      grant.scope === scope && grant.target_ids !== undefined ? [grant.target_ids] : [],
    );
    // An omitted list cannot override an explicit restriction, including an empty list.
    return explicit.length ? new Set(explicit.flat()) : null;
  }
  const manage = restriction(managementPermission);
  const message = restriction(messagesPermission);
  if (trace) {
    const shape = (set: Set<string> | null) =>
      set === null ? "omitted" : set.size ? "restricted" : "empty";
    trace.managementTargets = shape(manage);
    trace.messagingTargets = shape(message);
  }
  const provided = input.wabas.length ? new Set(input.wabas) : (manage ?? message);
  const candidates = [...(provided ?? [])].filter(
    (waba) => (!manage || manage.has(waba)) && (!message || message.has(waba)),
  );
  if (trace) trace.candidateCount = candidates.length;
  if (!candidates.length) {
    throw new WhatsAppSignupError(
      provided
        ? "The selected WhatsApp Business account is not authorized for both permissions. Reconnect and review the accounts shared in Meta."
        : "Meta did not identify a selected WhatsApp Business account. Reconnect and select one office account.",
      "candidates",
    );
  }
  if (candidates.length !== 1) {
    throw new WhatsAppSignupError(
      "Meta returned multiple possible accounts. Reconnect and explicitly select one office account.",
      "candidates",
    );
  }
  trace?.passed.push("candidates");

  const waba = candidates[0]!;
  const account: EmployeeMeta = { phone: input.phone ?? waba, waba, token, embedded: true };
  const wabaReply = await waRequest(
    "/waba?fields=id",
    { signal: AbortSignal.timeout(8000) },
    account,
  );
  const wabaIdentity = z.object({ id }).safeParse(wabaReply.body);
  if (!wabaReply.ok || !wabaIdentity.success || wabaIdentity.data.id !== waba) {
    throw new WhatsAppSignupError(
      "Meta did not verify access to the selected WhatsApp Business account. Review the assets shared with SIMEX.",
      "waba",
    );
  }
  trace?.passed.push("waba");
  account.phone = await resolvePhone(account, input.phone);
  trace?.passed.push("phone");
  const phone = await phoneInfo(account);
  trace?.passed.push("ownership");
  const address = phone.display_phone_number.replace(/\D/g, "");
  if (!/^[1-9]\d{6,14}$/.test(address)) {
    throw new WhatsAppSignupError(
      "Meta did not return an international office phone number.",
      "ownership",
    );
  }
  const coexistence = phone.is_on_biz_app === true;
  if (input.coexistence === true && !coexistence) {
    throw new WhatsAppSignupError(
      "Meta has not confirmed Business Coexistence for this number.",
      "coexistence",
    );
  }
  if (coexistence) trace?.passed.push("coexistence");
  const expiresAt = expiry !== null ? new Date(expiry * 1000).toISOString() : null;
  return { account, phone, address, coexistence, expiresAt };
}

export async function finishWhatsAppProviderSetup(
  signup: Awaited<ReturnType<typeof authorizeWhatsAppSignup>>,
  app: WhatsAppSignupConfig,
  trace?: SignupTrace,
) {
  const health = await metaWebhookHealth(app);
  const required = signup.coexistence
    ? health.missing
    : health.missing.filter((field) => field === "messages" || field === "account_update");
  if (health.state !== "verified" || required.length) {
    throw new WhatsAppSignupError(
      "The SIMEX Meta webhook is not ready for this connection. Ask a Developer to check Integration readiness.",
      "webhook",
    );
  }

  const { account, phone } = signup;
  if (phone.platform_type !== "CLOUD_API" || phone.status !== "CONNECTED") {
    if (
      signup.coexistence ||
      phone.platform_type === "ON_PREMISE" ||
      !["PENDING", "UNREGISTERED", "DISCONNECTED"].includes(phone.status ?? "")
    ) {
      throw new WhatsAppSignupError(
        "Meta has not made this number ready for Cloud API. Check its status in WhatsApp Manager or choose a supported office number.",
      );
    }
    // Stable server-only PIN per app and phone. Retrying registration uses the same PIN.
    const pin = (
      createHmac("sha256", Buffer.from(env("COMM_MAILBOX_ENCRYPTION_KEY"), "base64url"))
        .update(`simex-crm:wa-cloud-registration-pin:v1:${app.appId}:${account.phone}`)
        .digest()
        .readUInt32BE() % 1_000_000
    )
      .toString()
      .padStart(6, "0");
    const registration = await waRequest(
      "/register",
      jsonPost({ messaging_product: "whatsapp", pin }),
      account,
    );
    if (!registration.ok || (registration.body as { success?: boolean } | null)?.success !== true) {
      throw new WhatsAppSignupError(
        "Meta did not register the office number. Check verification or the existing two-step PIN in WhatsApp Manager, then reconnect.",
      );
    }
    const registered = await phoneInfo(account);
    if (registered.platform_type !== "CLOUD_API" || registered.status !== "CONNECTED") {
      throw new WhatsAppSignupError(
        "Meta is still enabling this office number. Wait briefly, then reconnect.",
      );
    }
  }

  // Reuse a verified subscription when the employee is reconnecting.
  if (!(await subscribed(account, app.appId))) {
    const subscription = await waRequest("/subscribed_apps", { method: "POST" }, account);
    if (
      !subscription.ok ||
      (subscription.body as { success?: boolean } | null)?.success !== true ||
      !(await subscribed(account, app.appId))
    ) {
      throw new WhatsAppSignupError(
        "Meta could not confirm the SIMEX app subscription for this business account.",
        "webhook",
      );
    }
  }
  trace?.passed.push("webhook");
}

function jsonPost(body: Record<string, string>): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

async function subscribed(account: EmployeeMeta, appId: string) {
  const result = await waRequest("/subscribed_apps", {}, account);
  const list = z
    .object({
      data: z.array(
        z.object({ whatsapp_business_api_data: z.object({ id }).optional(), id: id.optional() }),
      ),
    })
    .safeParse(result.body);
  return (
    result.ok &&
    list.success &&
    list.data.data.some((row) => (row.whatsapp_business_api_data?.id ?? row.id) === appId)
  );
}

export async function requestCoexistenceSync(
  account: EmployeeMeta,
  type: "smb_app_state_sync" | "history",
) {
  const result = await waRequest(
    "/smb_app_data",
    jsonPost({ messaging_product: "whatsapp", sync_type: type }),
    account,
  );
  const parsed = z.object({ request_id: z.string().min(1).max(200) }).safeParse(result.body);
  if (!result.ok || !parsed.success) return null;
  return parsed.data.request_id;
}
