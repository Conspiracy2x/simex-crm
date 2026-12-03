import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useLocationClock } from "@/hooks/use-location-clock";
import { isMemberLocationVisible } from "@/lib/member-location-visibility";

afterEach(() => vi.useRealTimers());

it("automatically hides a member marker at 12 hours even when location data never changes", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-28T11:59:59Z"));
  const locations = [{ recorded_at: "2026-11-28T00:00:00Z" }];
  const { result, unmount } = renderHook(() => useLocationClock(locations));
  expect(isMemberLocationVisible("2026-11-28T00:00:00Z", result.current)).toBe(true);
  act(() => vi.advanceTimersByTime(1000));
  expect(isMemberLocationVisible("2026-11-28T00:00:00Z", result.current)).toBe(false);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});
