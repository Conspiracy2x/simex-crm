# Deployment guide (GitHub → Vercel → Supabase)

> SIMEX CRM uses Codex on the development fork and releases through the original upstream repository.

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
   Supabase endpoint outside a Vercel Production build.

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
     plus the same two paths for any authorized isolated preview domain you use.
4. **Email delivery:** Supabase's built-in mailer is rate-limited and meant for testing. For
   production, set **Auth → SMTP Settings** to your mail provider.
5. **First Owner:** see [BOOTSTRAP_OWNER.md](./BOOTSTRAP_OWNER.md).
6. **Server logic:** database workflows use guarded Postgres RPCs. TanStack server functions handle
   provider communication and webhook processing. See [Communications](./COMMUNICATIONS.md).

## 4. Vercel
1. Use the existing Vercel project. Verify the Git source and production domain in its settings.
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
   Set provider variables and scheduler configuration in [Communications](./COMMUNICATIONS.md).
   Production values must be set in Vercel. The repository has no production environment file.
5. Deploy. Add the Vercel domain to Supabase redirect URLs (step 3.3).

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
- [ ] Register → verification email arrives → link opens `/pending` → "Awaiting approval".
- [ ] Developer or Admin approves the user from **Approvals**; the user can then open the map.
- [ ] Forgot password email → `/reset-password` → new password works.
- [ ] Map tiles load and the OpenStreetMap attribution is visible.
- [ ] Notification bell updates live when a lead is assigned.
- [ ] WhatsApp receives and sends with a normal CRM sign-in from the deployed hostname.
- [ ] A dedicated test mailbox connects, imports, sends and resumes partial sync.
