export const resetLinkMessage =
  "This reset link is invalid, expired, or already used. Request a new link to continue.";

export const resetConnectionMessage =
  "Couldn’t reach the password reset service. Check your connection and try again.";

export function readPasswordRedirect(search: string, hash: string) {
  const query = new URLSearchParams(search);
  const fragment = new URLSearchParams(hash.slice(1));
  if (
    query.has("error") ||
    query.has("error_code") ||
    fragment.has("error") ||
    fragment.has("error_code")
  )
    return { kind: "invalid" } as const;

  // Current reset requests use the implicit flow. A foreign PKCE verifier cannot be recreated.
  if (query.has("code")) return { kind: "code" } as const;

  const accessToken = fragment.get("access_token");
  const refreshToken = fragment.get("refresh_token");
  if (fragment.size || query.size) {
    if (fragment.get("type") !== "recovery" || !accessToken || !refreshToken)
      return { kind: "invalid" } as const;
    return {
      kind: "legacy",
      access_token: accessToken,
      refresh_token: refreshToken,
    } as const;
  }

  return { kind: "clean" } as const;
}

// Supabase can fall back to the Site URL. Keep explicit recovery callbacks out of CRM login.
export function passwordRecoveryDestination(
  location: Pick<Location, "pathname" | "search" | "hash">,
) {
  const fragment = new URLSearchParams(location.hash.slice(1));
  const query = new URLSearchParams(location.search);
  if (fragment.get("type") !== "recovery" && query.get("type") !== "recovery") return null;

  const callback = fragment.has("token_hash") && fragment.get("type") === "recovery";
  const destination = callback ? "/auth-callback" : "/reset-password";
  if (location.pathname.replace(/\/$/, "") === destination) return null;

  const redirect = readPasswordRedirect(location.search, location.hash);
  if (callback || redirect.kind === "legacy") return destination + location.hash;
  // Pass only enough information to display the right error. A foreign code cannot be exchanged.
  return (
    destination +
    (redirect.kind === "code"
      ? "#error_code=invalid_recovery_code"
      : "#error_code=invalid_recovery_link")
  );
}

export function shouldInitializeAppSession(url: URL, params: Record<string, string>) {
  return (
    url.pathname.replace(/\/$/, "") !== "/reset-password" &&
    params["type"] !== "recovery" &&
    !passwordRecoveryDestination(url) &&
    Boolean(
      params["access_token"] ||
      params["error"] ||
      params["error_description"] ||
      params["error_code"],
    )
  );
}

export function passwordValidation(password: string, confirmation: string) {
  if (password.length < 8 || password.length > 72) return "Use 8 to 72 characters.";
  if (password !== confirmation) return "The passwords do not match.";
  return null;
}

export function clearPasswordLinkUrl() {
  if (window.location.search || window.location.hash)
    window.history.replaceState(window.history.state, "", window.location.pathname);
}
