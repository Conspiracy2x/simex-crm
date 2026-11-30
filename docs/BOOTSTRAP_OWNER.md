# Provisioning the first Developer

SIMEX CRM never promotes a public registrant automatically. The first Developer is created once,
by someone with access to the Supabase dashboard.

1. **Register the trusted account** in the app (`/auth` → Register) and click the verification link
   in the email. The account now waits in *Pending approval*.
2. **Find the user** (optional check): Supabase dashboard → Authentication → Users. Copy the user's ID.
3. **Promote it** in Supabase dashboard → SQL Editor:

   ```sql
   select private.bootstrap_owner('developer@yourcompany.com');
   ```

   The function only works while **no Developer exists**, only for a verified email, and cannot be
   called from the app or the public API (it is not exposed and `EXECUTE` is revoked from all app roles).
   It activates the profile, grants the Developer role, puts the user in the first team ("Head Office")
   and writes an audit entry `member.owner_bootstrapped`.
4. **Verify**: sign in. You land on the map and see Approvals, Members, Roles, Audit log and
   Organization in the navigation. In SQL:

   ```sql
   select p.email, p.status, r.role from public.profiles p join public.user_roles r on r.user_id = p.id where r.role = 'developer';
   ```

After this, approve everyone else from **Approvals** in the app. To add more Developers later, the Developer
uses **Members → Change role** (or enables "Allow admins to grant the Developer role" in Organization settings).
