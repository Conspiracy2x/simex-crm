import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UIEvent } from "react";
import { useLeadTabVisibility } from "@/hooks/use-lead-tab-visibility";

afterEach(() => vi.useRealTimers());

function setup(enabled = true) {
  vi.useFakeTimers();
  const hook = renderHook(() => useLeadTabVisibility(enabled, "test-lead"));
  const element = document.createElement("div");
  function scroll(top: number) {
    element.scrollTop = top;
    act(() => hook.result.current.onScroll({ currentTarget: element } as UIEvent<HTMLDivElement>));
  }
  function settle() {
    act(() => vi.advanceTimersByTime(240));
  }
  return { ...hook, scroll, settle };
}

describe("mobile lead tab scrolling", () => {
  it("hides for cumulative downward movement and reappears for upward movement", () => {
    const h = setup();
    for (let top = 5; top <= 30; top += 5) h.scroll(top);
    expect(h.result.current.hidden).toBe(true);
    h.settle();
    h.scroll(90);
    h.scroll(60);
    expect(h.result.current.hidden).toBe(false);
  });
  it("ignores layout-driven scroll clamping during hide/show so the tabs cannot flicker", () => {
    const h = setup();
    h.scroll(100);
    expect(h.result.current.hidden).toBe(true);
    h.scroll(40);
    expect(h.result.current.hidden).toBe(true);
    h.settle();
    h.scroll(10);
    expect(h.result.current.hidden).toBe(false);
  });
  it("ignores small direction jitter instead of toggling the tab bar", () => {
    const h = setup();
    h.scroll(100);
    h.settle();
    for (const top of [98, 100, 96, 99, 97, 100]) h.scroll(top);
    expect(h.result.current.hidden).toBe(true);
  });
  it("never hides desktop tabs", () => {
    const h = setup(false);
    h.scroll(100);
    expect(h.result.current.hidden).toBe(false);
  });
  it("changing tabs restores the navigation and resets direction tracking", () => {
    const h = setup();
    h.scroll(100);
    act(() => h.result.current.reset());
    expect(h.result.current.hidden).toBe(false);
    h.scroll(5);
    expect(h.result.current.hidden).toBe(false);
  });
});
