import { QueryClient } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { recentLeadsQueryOptions } from "@/hooks/use-leads";

const { from } = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from } }));

it("fetches at most five live leads for the creator and organization in original creation order", async () => {
  const result = { id: "new-lead", name: "New lead", latitude: null, longitude: null };
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    abortSignal: vi.fn().mockResolvedValue({ data: [result], error: null }),
  };
  from.mockReturnValue(query);
  const client = new QueryClient();
  const options = recentLeadsQueryOptions("org-a", "employee-a");
  expect(await client.fetchQuery(options)).toEqual([result]);
  expect(from).toHaveBeenCalledWith("leads");
  expect(query.eq.mock.calls).toEqual([
    ["organization_id", "org-a"],
    ["created_by", "employee-a"],
  ]);
  expect(query.is).toHaveBeenCalledWith("deleted_at", null);
  expect(query.order.mock.calls).toEqual([["created_at", { ascending: false }], ["id"]]);
  expect(query.limit).toHaveBeenCalledWith(5);
  expect(query.abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
  expect(options.queryKey).not.toEqual(recentLeadsQueryOptions("org-a", "employee-b").queryKey);
  expect(options.queryKey).not.toEqual(recentLeadsQueryOptions("org-b", "employee-a").queryKey);
  await client.invalidateQueries({ queryKey: ["leads"] });
  expect(client.getQueryState(options.queryKey)?.isInvalidated).toBe(true);
  client.clear();
});
