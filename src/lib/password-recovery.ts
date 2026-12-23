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

export function passwordValidation(password: string, confirmation: string) {
  if (password.length < 8 || password.length > 72) return "Use 8 to 72 characters.";
  if (password !== confirmation) return "The passwords do not match.";
  return null;
}

export function clearPasswordLinkUrl() {
  if (window.location.search || window.location.hash)
    window.history.replaceState(window.history.state, "", window.location.pathname);
}
