/** The suites create and delete users and business records. Only a local fixture is allowed. */
export function requireLocalSupabase(url: string | undefined) {
  if (!url) throw new Error("Set SUPABASE_URL to a disposable local Supabase instance.");
  const target = new URL(url);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(target.hostname)) {
    throw new Error("Mutating integration tests require a disposable loopback Supabase instance.");
  }
  return target.origin;
}
