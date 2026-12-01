# Deployment guide (GitHub → Vercel → Supabase)

> Status: the app is developed and previewed in Lovable. A Vercel deployment has **not** been
> verified from this workspace — follow the checklist at the end to confirm it on your side.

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
2. Lovable pushes every change to the default branch; edits you push to GitHub sync back.

## 3. Supabase
1. **Migrations** live in `supabase/migrations/`. For a fresh Supabase project:
   ```bash
   npx supabase link --project-ref <ref>
   npx supabase db push
   ```
   They enable PostGIS in `extensions`, create all tables/RLS/functions, schedule the hourly
   `simex-reminders` cron job, add `notifications` to Realtime, and seed the "SIMEX" organization
   with a "Head Office" team. (The connected project already has them applied.)
2. **Auth → Providers → Email:** keep *Confirm email* **on** (registration relies on it).
3. **Auth → URL Configuration:**
   - Site URL: `https://<your-domain>`
   - Redirect URLs: `https://<your-domain>/pending`, `https://<your-domain>/reset-password`,
     plus the same two paths for the Lovable preview URL and any Vercel preview domain you use.
4. **Email delivery:** Supabase's built-in mailer is rate-limited and meant for testing. For
   production, set **Auth → SMTP Settings** to your mail provider.
5. **First Owner:** see [BOOTSTRAP_OWNER.md](./BOOTSTRAP_OWNER.md).
6. **Edge Functions:** none are required. All server-side logic runs as Postgres functions
   (called with `supabase.rpc`) under row-level security.

## 4. Vercel
1. **Add New �� Project → Import** the GitHub repository.
2. Framework preset: *Other* (the repo's `vercel.json` sets `npm install` / `npm run build`).
3. Node.js version: 22.x (Project Settings → General).
4. Environment variables (Production + Preview):
   | Name | Value |
   |---|---|
   | `VITE_SUPABASE_URL` | `https://<ref>.supabase.co` |
   | `VITE_SUPABASE_PUBLISHABLE_KEY` | your publishable key |
   | `VITE_SUPABASE_PROJECT_ID` | `<ref>` |
   | `SUPABASE_URL` | `https://<ref>.supabase.co` |
   | `SUPABASE_PUBLISHABLE_KEY` | your publishable key |
   | `NITRO_PRESET` | `vercel` |
   Never add the service-role key to Vercel.
5. Deploy. Add the Vercel domain to Supabase redirect URLs (step 3.3).

## 5. Local development
```bash
npm install
cp .env.example .env   # fill in your project values
npm run dev            # http://localhost:8080
npm test               # unit tests
```
Permission integration test (creates and deletes temporary users — use a non-production project):
```bash
SUPABASE_URL=... SUPABASE_PUBLISHABLE_KEY=... SUPABASE_SERVICE_ROLE_KEY=... bun tests/integration/permissions.e2e.ts
```

## 6. Production verification checklist
- [ ] `/` loads, `/map` redirects to `/auth` when signed out, refreshing `/leads/<id>` works.
- [ ] Register → verification email arrives → link opens `/pending` → "Awaiting approval".
- [ ] Owner approves the user from **Approvals**; the user can then open the map.
- [ ] Forgot password email → `/reset-password` → new password works.
- [ ] Map tiles load and the OpenStreetMap attribution is visible.
- [ ] Notification bell updates live when a lead is assigned.
