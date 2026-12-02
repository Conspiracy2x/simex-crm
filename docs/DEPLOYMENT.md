# Deployment guide (GitHub → Vercel → Supabase)

> SIMEX CRM is developed in Lovable and Codex, with GitHub as the source of truth.
> Verify the target environment before releasing changes from either tool.

## 1. Architecture recap
- **Frontend + server rendering:** TanStack Start (React 19, Vite). The build is produced by Nitro,
  which outputs a target-specific bundle (Cloudflare by default, Vercel when built on Vercel).
- **Backend:** your Supabase project — Postgres + PostGIS (in the `extensions` schema), Auth,
  row-level security, SQL functions for every sensitive workflow, `pg_cron` for hourly reminders,
  Realtime for the notification bell. There is no separate server to host.
- **Maps:** Leaflet + OpenStreetMap tiles (configurable in Organization settings), marker clustering,
  Geoman for polygon drawing. No paid map or geocoding APIs.

## 2. GitHub
1. In Lovable: **Connectors → GitHub → Connect project** and pick the account/repo name.
2. Use `main` as the shared branch for Lovable and Codex. Confirm that Lovable is on `main`.
   Review the branch diff and synchronize through GitHub before switching tools.
3. In Vercel, verify that `main` is the Production Branch. Review and validate changes before
   pushing to `main`, since a push can trigger a production deployment. Use a local build or a
   Vercel Preview with isolated Supabase and provider credentials for pre-release testing. Keep
   production domains and credentials scoped to Production.

## 3. Supabase
1. **Migrations** live in `supabase/migrations/`. For a fresh Supabase project:
   ```bash
   npx supabase link --project-ref <ref>
   npx supabase db push
   ```
   They enable PostGIS in `extensions`, create all tables/RLS/functions, schedule the hourly
   `simex-reminders` cron job, add `notifications` to Realtime, and seed the "SIMEX" organization
   with a "Head Office" team. (Compare the target migration ledger before applying anything.)
2. **Auth → Providers → Email:** keep *Confirm email* **on** (registration relies on it).
3. **Auth → URL Configuration:**
   - Site URL: `https://<your-domain>`
   - Redirect URLs: `https://<your-domain>/pending`, `https://<your-domain>/reset-password`,
     plus the same two paths for the Lovable preview URL and any Vercel preview domain you use.
4. **Email delivery:** Supabase's built-in mailer is rate-limited and meant for testing. For
   production, set **Auth → SMTP Settings** to your mail provider.
5. **First Owner:** see [BOOTSTRAP_OWNER.md](./BOOTSTRAP_OWNER.md).
6. **Server logic:** database workflows use guarded Postgres RPCs. TanStack server functions handle
   provider communication and webhook processing. See [Communications](./COMMUNICATIONS.md).

## 4. Vercel
1. **Add New → Project → Import** the GitHub repository.
2. Framework preset: *Other* (the repo's `vercel.json` sets `bun install --frozen-lockfile` / `npm run build`).
3. Set Node.js 24.x in Project Settings → General. Use the checked-in Bun lockfile.
4. Set these independently for Production and Preview. Browser and server must agree within each environment:
   | Name | Value |
   |---|---|
   | `VITE_SUPABASE_URL` | `https://<ref>.supabase.co` |
   | `VITE_SUPABASE_PUBLISHABLE_KEY` | your publishable key |
   | `VITE_SUPABASE_PROJECT_ID` | `<ref>` |
   | `SUPABASE_URL` | `https://<ref>.supabase.co` |
   | `SUPABASE_PUBLISHABLE_KEY` | your publishable key |
   | `NITRO_PRESET` | `vercel` |
   Communications need `SUPABASE_SERVICE_ROLE_KEY` in the trusted Vercel server runtime.
   Use the matching project's service-role key. Never put it in a `VITE_*` variable.
   Set provider variables in [Communications](./COMMUNICATIONS.md). Configure Lovable Preview
   separately with its staging Supabase public values and any preview-only connector secrets.
5. Deploy. Add the Vercel domain to Supabase redirect URLs (step 3.3).

## 5. Local development
```bash
bun install --frozen-lockfile
cp .env.example .env.local   # use local or staging values
bun run dev
bun run typecheck
bun run test
bun run lint
NITRO_PRESET=vercel bun run build
```
Permission integration test (creates and deletes temporary users — use a non-production project):
```bash
SUPABASE_URL=... SUPABASE_PUBLISHABLE_KEY=... SUPABASE_SERVICE_ROLE_KEY=... bun tests/integration/permissions.e2e.ts
```

## 6. Production verification checklist
- [ ] `/` loads, `/map` redirects to `/auth` when signed out, refreshing `/leads/<id>` works.
- [ ] Register → verification email arrives → link opens `/pending` → "Awaiting approval".
- [ ] Developer or Admin approves the user from **Approvals**; the user can then open the map.
- [ ] Forgot password email → `/reset-password` → new password works.
- [ ] Map tiles load and the OpenStreetMap attribution is visible.
- [ ] Notification bell updates live when a lead is assigned.
- [ ] WhatsApp receives and sends with a normal CRM sign-in from the deployed hostname.
- [ ] A dedicated test mailbox connects, imports, sends and resumes partial sync.
