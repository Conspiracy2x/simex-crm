import { describe, expect, it } from "vitest";
import { CRM_PRODUCTION_ORIGIN } from "@/lib/auth-email-redirect";
import config from "../../supabase/config.toml?raw";
import confirmation from "../../supabase/templates/confirmation.html?raw";
import recovery from "../../supabase/templates/recovery.html?raw";
import invite from "../../supabase/templates/invite.html?raw";
import localConfirmation from "../../supabase/templates/development/confirmation.html?raw";
import localRecovery from "../../supabase/templates/development/recovery.html?raw";
import localInvite from "../../supabase/templates/development/invite.html?raw";

import change from "../../supabase/templates/email_change.html?raw";
import localChange from "../../supabase/templates/development/email_change.html?raw";
const templates = [
  { name: "email_change", production: change, development: localChange, type: "email_change" },
  { name: "confirmation", production: confirmation, development: localConfirmation, type: "email" },
  { name: "recovery", production: recovery, development: localRecovery, type: "recovery" },
  { name: "invite", production: invite, development: localInvite, type: "invite" },
];

const tokenHash = "fixture_auth_token_hash";

function expectCallback(html: string, origin: string, type: string) {
  const document = new DOMParser().parseFromString(html, "text/html");
  const href = document.querySelector("a")!.getAttribute("href")!;
  const url = new URL(href);

  expect(url.origin).toBe(origin);
  expect(url.pathname).toBe("/auth-callback");
  expect(url.search).toBe("");
  expect([...new URLSearchParams(url.hash.slice(1))]).toEqual([
    ["type", type],
    ["token_hash", tokenHash],
  ]);
  expect(document.querySelector("img")!.getAttribute("src")).toBe(
    `${origin}/assets/simex-crm-email-logo.png`,
  );
}

describe("SIMEX CRM authentication email templates", () => {
  it.each(templates)("$name pins the production callback and logo", ({ production, type }) => {
    const html = production.replaceAll("{{ .TokenHash }}", tokenHash);
    // No dependency on a mutable Site URL, request redirect, or default confirmation link.
    expect(html).not.toContain("{{");
    expectCallback(html, CRM_PRODUCTION_ORIGIN, type);
  });

  it.each(templates)("$name uses the isolated project's Site URL in development", (template) => {
    expect(config).toContain(`"./supabase/templates/development/${template.name}.html"`);
    const origin = "http://localhost:3000";
    const html = template.development
      .replaceAll("{{ .TokenHash }}", tokenHash)
      .replaceAll("{{ .SiteURL }}", origin);
    expect(html).not.toContain("{{");
    expectCallback(html, origin, template.type);
  });
});
