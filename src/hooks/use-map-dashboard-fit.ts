import { useLayoutEffect, useRef, useState } from "react";

const MAX_TASK_PREVIEW = 5;
// Two compact task rows (one per day), including borders, plus a little hysteresis.
const ROW_PAIR_SPACE = 68;

export type DashboardFit = {
  taskLimit: number;
  compactAt: { height: number; width: number } | null;
  denseAt?: { height: number; width: number; comfortableHeight?: number };
};

export function nextDashboardFit(
  current: DashboardFit,
  available: number,
  width: number,
  content: number,
): DashboardFit {
  // Mobile uses display:contents and its own existing drawers.
  if (available <= 0 || width <= 0) return current;
  if (
    current.denseAt &&
    (available > current.denseAt.height + 40 ||
      width > current.denseAt.width + 40 ||
      (current.taskLimit === 0 &&
        available - content > 180 &&
        (current.denseAt.comfortableHeight ?? available) - content > 180))
  )
    return { taskLimit: 0, compactAt: null };
  if (current.compactAt) {
    // Re-measure the full preview only when the viewport has changed. This prevents
    // alternating between the short drawer shortcuts and an oversized full dashboard.
    if (available > current.compactAt.height || width > current.compactAt.width) {
      return { taskLimit: 0, compactAt: null };
    }
    return current;
  }
  if (content > available) {
    if (current.taskLimit > 0) return { ...current, taskLimit: current.taskLimit - 1 };
    if (available >= 768 && !current.denseAt)
      return { ...current, denseAt: { height: available, width, comfortableHeight: content } };
    return { ...current, compactAt: { height: available, width } };
  }
  if (
    current.taskLimit < MAX_TASK_PREVIEW &&
    available - content >= (available >= 768 && !current.denseAt ? 100 : ROW_PAIR_SPACE)
  ) {
    return { ...current, taskLimit: current.taskLimit + 1 };
  }
  return current;
}

export function useMapDashboardFit() {
  const dashboard = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<DashboardFit>({ taskLimit: 1, compactAt: null });

  useLayoutEffect(() => {
    const panel = dashboard.current;
    const body = content.current;
    if (!panel || !body) return;
    const measure = () => {
      const available = panel.clientHeight;
      const width = panel.clientWidth;
      const height = Math.ceil(body.getBoundingClientRect().height);
      setFit((current) => nextDashboardFit(current, available, width, height));
    };
    // Observe both independently: content changes on asynchronous queries and
    // the available height changes when the map viewport or bottom toolbar resizes.
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    observer.observe(body);
    measure();
    return () => observer.disconnect();
  }, [fit]);

  return {
    dashboard,
    content,
    taskLimit: fit.taskLimit,
    compact: !!fit.compactAt,
    dense: !!fit.denseAt,
  };
}
