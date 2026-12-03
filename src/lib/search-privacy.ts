/** Internal CRM pages must never appear in search results. */
export const SEARCH_ROBOTS = "noindex, nofollow, noarchive, nosnippet, noimageindex";

export function withSearchPrivacy(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("X-Robots-Tag", SEARCH_ROBOTS);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
