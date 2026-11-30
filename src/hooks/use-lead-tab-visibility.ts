import { useEffect, useRef, useState, type UIEvent } from "react";

/** Keep layout-induced scroll events out of the direction detector. */
export function useLeadTabVisibility(enabled: boolean, leadId: string) {
  const [hidden, setHidden] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const movement = useRef({ top: 0, travel: 0, hidden: false, resizing: false });
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function reset() {
    if (settleTimer.current) clearTimeout(settleTimer.current);
    movement.current = { top: 0, travel: 0, hidden: false, resizing: false };
    scrollRef.current?.scrollTo({ top: 0 });
    setHidden(false);
  }

  useEffect(() => {
    movement.current = { top: 0, travel: 0, hidden: false, resizing: false };
    setHidden(false);
    return () => {
      if (settleTimer.current) clearTimeout(settleTimer.current);
    };
  }, [enabled, leadId]);

  function onScroll(e: UIEvent<HTMLDivElement>) {
    const element = e.currentTarget;
    const state = movement.current;
    const top = Math.max(0, element.scrollTop);
    const delta = top - state.top;
    state.top = top;
    if (!enabled || state.resizing) return;
    // Accumulate intentional movement; small trackpad/touch events still count, but jitter doesn't.
    state.travel = Math.sign(delta) === Math.sign(state.travel) ? state.travel + delta : delta;
    const next =
      top < 24 ? false : state.travel > 24 ? true : state.travel < -24 ? false : state.hidden;
    if (next === state.hidden) return;
    // The bar stays outside the reading pane. Ignore scroll clamping during its size transition.
    state.hidden = next;
    state.travel = 0;
    state.resizing = true;
    setHidden(next);
    settleTimer.current = setTimeout(() => {
      state.top = element.scrollTop;
      state.travel = 0;
      state.resizing = false;
    }, 240);
  }

  return { hidden: enabled && hidden, scrollRef, onScroll, reset };
}
