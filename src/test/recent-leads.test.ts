import { QueryClient } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { recentLeadsQueryOptions } from "@/hooks/use-leads";

const { from } = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from } }));

it("fetches at most three live leads in the organization, regardless of creator, in original creation order", async () => {
  const result = { id: "new-lead", name: "New lead", latitude: null, longitude: null };
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    abortSignal: vi.fn().mockResolvedValue({ data: [result], error: null, count: 42 }),
  };
  from.mockReturnValue(query);
  const client = new QueryClient();
  const options = recentLeadsQueryOptions("org-a", "employee-a");
  expect(await client.fetchQuery(options)).toEqual({ rows: [result], count: 42 });
  expect(from).toHaveBeenCalledWith("leads");
  expect(query.eq.mock.calls).toEqual([["organization_id", "org-a"]]);
  expect(query.is).toHaveBeenCalledWith("deleted_at", null);
  expect(query.order.mock.calls).toEqual([["created_at", { ascending: false }], ["id"]]);
  expect(query.limit).toHaveBeenCalledWith(3);
  expect(query.abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
  expect(options.queryKey).not.toEqual(recentLeadsQueryOptions("org-a", "employee-b").queryKey);
  expect(options.queryKey).not.toEqual(recentLeadsQueryOptions("org-b", "employee-a").queryKey);
  await client.invalidateQueries({ queryKey: ["leads"] });
  expect(client.getQueryState(options.queryKey)?.isInvalidated).toBe(true);
  client.clear();
});
