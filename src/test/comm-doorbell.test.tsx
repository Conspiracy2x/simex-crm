import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  invalidate: vi.fn(),
  off: vi.fn(),
  subscribe: vi.fn(),
  on: vi.fn(),
}));

vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original()),
  useQueryClient: () => ({ invalidateQueries: mocks.invalidate }),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    realtime: { setAuth: vi.fn() },
    channel: () => {
      const channel = { on: mocks.on, subscribe: mocks.subscribe };
      mocks.on.mockReturnValue(channel);
      mocks.subscribe.mockReturnValue(channel);
      return channel;
    },
    removeChannel: mocks.off,
  },
}));

import { useCommDoorbell } from "@/lib/comm/data";

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("catches up without Realtime and leaves personal drafts and preferences out", () => {
  const hook = renderHook(() => useCommDoorbell("org"));
  vi.advanceTimersByTime(60_300);
  expect(mocks.invalidate).toHaveBeenCalledOnce();
  const filter = mocks.invalidate.mock.calls[0]?.[0];
  expect(filter.predicate({ queryKey: ["comm", "conversations"] })).toBe(true);
  expect(filter.predicate({ queryKey: ["comm", "draft"] })).toBe(false);
  expect(filter.predicate({ queryKey: ["comm", "prefs"] })).toBe(false);
  hook.unmount();
  vi.advanceTimersByTime(120_000);
  expect(mocks.invalidate).toHaveBeenCalledOnce();
});

it("refreshes immediately after a private Realtime subscription joins", () => {
  const hook = renderHook(() => useCommDoorbell("org"));
  mocks.subscribe.mock.calls[0]?.[0]("SUBSCRIBED");
  vi.advanceTimersByTime(300);
  expect(mocks.invalidate).toHaveBeenCalledOnce();
  hook.unmount();
});
