# Deployment guide (GitHub → Vercel → Supabase)

> SIMEX CRM uses GitHub as the source of truth and releases through the original upstream repository.

## 1. Architecture recap

- **Frontend + server rendering:** TanStack Start (React 19, Vite). The build is produced by Nitro,
  which outputs a target-specific bundle (Cloudflare by default, Vercel when built on Vercel).
- **Backend:** your Supabase project — Postgres + PostGIS (in the `extensions` schema), Auth,
  row-level security, SQL functions for every sensitive workflow, `pg_cron` for hourly reminders,
  Realtime for the notification bell. There is no separate server to host.
- **Maps:** Leaflet + OpenStreetMap tiles (configurable in Organization settings), marker clustering,
  Geoman for polygon drawing. No paid map or geocoding APIs.

## 2. GitHub

1. Work on `Conspiracy2x/simex-crm` branch `main`. Keep the existing Vercel project pointed
   at `boop-lama/simex-crm` and confirm that its Production branch is `main`.
2. Review and validate release changes before opening a pull request upstream. An upstream merge
   may trigger production. Obtain approval before merging or applying production SQL.
3. Keep local and preview credentials separate. The build rejects the existing production
   Supabase endpoint outside Vercel Production. Use the local Supabase stack or loopback fixtures
   for local development. Keep Production environment variables scoped to Vercel Production.

## 3. Supabase

1. **Migrations** live in `supabase/migrations/`. For a fresh Supabase project:
   ```bash
   npx supabase link --project-ref <ref>
   npx supabase db push
   ```
   They enable PostGIS in `extensions`, create all tables/RLS/functions, schedule the hourly
   `simex-reminders` cron job, add `notifications` to Realtime, and seed the "SIMEX" organization
   with a "Head Office" team. (Compare the target migration ledger before applying anything.)
2. **Auth → Providers → Email:** keep _Confirm email_ **on** (registration relies on it).
3. **Auth → URL Configuration:**
   - Set **Site URL** to `https://simex-crm.vercel.app` for the production CRM. Verify this
     origin against the existing Vercel project's Domains page.
   - Keep the exact redirect URLs `https://simex-crm.vercel.app/pending` (signup) and
     `https://simex-crm.vercel.app/reset-password` (recovery). Preserve unrelated, approved
     redirects already in use. Review any entries for `simex-crm-tash24.vercel.app`, generated
     deployment domains, or wildcard aliases against the Vercel Domains list. Remove them only
     after approval and verification that they serve no legitimate flow. Use a separate Site URL
     and allow list for each isolated Auth project.
   - No new Vercel environment variables are needed for Auth redirects. The existing production
     Supabase browser URL identifies production, so requests use the canonical CRM origin even
     when the application was opened through an alias. Keep the existing public browser and
     server Supabase settings pointed at the same project.
4. **Branded Auth emails:** After `/auth-callback` and the logo asset are live in production,
   configure the existing production Supabase project in **Authentication → Email Templates**.
   Copy each HTML file and set its subject as shown below. The templates open the configured Site
   URL, where the user confirms the action before the callback verifies the one-time token.

   | Supabase template | Subject                       | HTML file                                                    |
   | ----------------- | ----------------------------- | ------------------------------------------------------------ |
   | Confirm signup    | Verify your SIMEX CRM account | [confirmation.html](../supabase/templates/confirmation.html) |
   | Reset password    | Reset your SIMEX CRM password | [recovery.html](../supabase/templates/recovery.html)         |
   | Invite user       | You’re invited to SIMEX CRM   | [invite.html](../supabase/templates/invite.html)             |

   The branded recovery button opens `https://simex-crm.vercel.app/auth-callback` with the
   one-time recovery token hash in the URL fragment. The callback verifies the link on button
   press, then opens `/reset-password` in the same tab. The callback is a direct link to the
   CRM, so it does not need an additional Supabase redirect entry. Install both updated branded
   templates in the existing hosted project. When the request supplies the exact approved
   production redirect, the templates pin the link and logo to the official origin. Isolated
   Auth projects use their own Site URL. Mail already sent can still point at an old host.
   Request fresh messages after rollout. Use the branded template for cross-browser recovery. A legacy implicit recovery link opens `/reset-password` even if Supabase sends
   it to the CRM home page. Correct the redirect allow list so new default-template links
   land directly on the reset form. A code-based link from a different setup requires a fresh email.

   In **Authentication → SMTP Settings**, set the sender name to **SIMEX CRM** using the
   existing verified SMTP sender address and provider. If custom SMTP is not configured, connect a
   provider and verify its sending domain first. Disable link tracking for Auth emails so the
   provider preserves the callback links. The checked-in Supabase config applies these templates
   to the local stack. A Git push or Vercel deploy does not update hosted Auth settings.

5. **First Owner:** see [BOOTSTRAP_OWNER.md](./BOOTSTRAP_OWNER.md).
6. **Server logic:** database workflows use guarded Postgres RPCs. TanStack server functions handle
   provider communication and webhook processing. See [Communications](./COMMUNICATIONS.md).

## 4. Vercel

1. Use the existing Vercel project. Verify the Git source and production domain in its settings.
2. Framework preset: _Other_ (the repo's `vercel.json` sets `bun install --frozen-lockfile` / `npm run build`).
3. Set Node.js 24.x in Project Settings → General. Use the checked-in Bun lockfile. Under
   Settings → Environment Variables, keep **Automatically expose System Environment Variables**
   enabled so the build and server can identify Vercel Production.
4. Set these independently for Production and Preview. Browser and server must agree within each environment:
   | Name                                                                                         | Value                       |
   | -------------------------------------------------------------------------------------------- | --------------------------- |
   | `VITE_SUPABASE_URL`                                                                          | `https://<ref>.supabase.co` |
   | `VITE_SUPABASE_PUBLISHABLE_KEY`                                                              | your publishable key        |
   | `VITE_SUPABASE_PROJECT_ID`                                                                   | `<ref>`                     |
   | `SUPABASE_URL`                                                                               | `https://<ref>.supabase.co` |
   | `SUPABASE_PUBLISHABLE_KEY`                                                                   | your publishable key        |
   | `NITRO_PRESET`                                                                               | `vercel`                    |
   | Communications need `SUPABASE_SERVICE_ROLE_KEY` in the trusted Vercel server runtime.        |
   | Use the matching project's service-role key. Never put it in a `VITE_*` variable.            |
   | Set provider variables and scheduler configuration in [Communications](./COMMUNICATIONS.md). |
   | Production values must be set in Vercel. The repository has no production environment file.  |
5. Deploy through upstream, then apply the hosted Auth settings in steps 3.3–3.4.

## 5. Local development

```bash
bun install --frozen-lockfile
cp .env.example .env.local   # replace the example values with the disposable local settings
bun run dev
bun run typecheck
bun run test
bun run test:db
bun run lint
NITRO_PRESET=vercel bun run build
```

Permission integration test against a disposable loopback Supabase instance (creates and deletes temporary users):

```bash
SUPABASE_URL=... SUPABASE_PUBLISHABLE_KEY=... SUPABASE_SERVICE_ROLE_KEY=... bun tests/integration/permissions.e2e.ts
```

## 6. Production verification checklist

- [ ] `/` loads, `/map` redirects to `/auth` when signed out, refreshing `/leads/<id>` works.
- [ ] Register as a test user. The message arrives from **SIMEX CRM** with the subject
      **Verify your SIMEX CRM account**. Open the link on a second device or signed-out browser,
      confirm on `/auth-callback`, and verify that `/pending` says **Awaiting approval**.
- [ ] Confirm the test user cannot open the map before approval. A Developer or Admin approves
      them from **Approvals**, then **Check again** opens the workspace or onboarding.
- [ ] Request a password reset and send an invitation to disposable test accounts. Verify
      both branded emails, open each callback and set a password. Confirm that an invited
      account still requires approval and a used link shows the recovery screen.
- [ ] Map tiles load and the OpenStreetMap attribution is visible.
- [ ] Notification bell updates live when a lead is assigned.
- [ ] WhatsApp receives and sends with a normal CRM sign-in from the deployed hostname.
- [ ] A dedicated test mailbox connects, imports, sends and resumes partial sync.
