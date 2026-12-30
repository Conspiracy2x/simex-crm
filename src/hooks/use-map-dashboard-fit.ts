import { useLayoutEffect, useRef } from "react";

const WIDE = "(width >= 48rem) and ((height > 31.25rem) or (pointer: fine))";
export const MAX_TASK_PREVIEW = 5;
export type DashboardFit = { scale: number; taskLimit: number; compact: boolean };

export function chooseDashboardFit(
  available: number,
  measure: (scale: number, taskLimit: number) => number,
): DashboardFit {
  const target = Math.floor(available * 0.94);
  let best: { fit: DashboardFit; score: number } | undefined;
  for (let taskLimit = 1; taskLimit <= MAX_TASK_PREVIEW; taskLimit++) {
    const minimum = measure(0, taskLimit);
    if (minimum > available) break;
    if (minimum > target && taskLimit > 1) break;
    let low = 0,
      high = 4;
    for (let i = 0; i < 7; i++) {
      const mid = (low + high) / 2;
      if (measure(mid, taskLimit) <= target) low = mid;
      else high = mid;
    }
    const height = measure(low, taskLimit);
    const score = Math.min(height / target, 1) * 4 + low * 0.85 + taskLimit * 0.09;
    if (!best || score > best.score)
      best = { fit: { scale: low, taskLimit, compact: false }, score };
  }
  if (best) return best.fit;
  if (measure(0, 0) <= available) return { scale: 0, taskLimit: 0, compact: false };
  return { scale: 0, taskLimit: 0, compact: true };
}

export function useMapDashboardFit() {
  const dashboard = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const panel = dashboard.current;
    const body = content.current;
    if (!panel || !body) return;
    const media = window.matchMedia(WIDE);
    let frame = 0;
    const apply = (element: HTMLElement, { scale, taskLimit, compact }: DashboardFit) => {
      // Set layout tokens directly so the synchronous measurement sees each candidate.
      const tokens = {
        gap: 4 + 3 * scale,
        pad: 4 + 3 * scale,
        row: 1 + 2 * scale,
        logo: 22 + 5 * scale,
        title: 12 + 1.25 * scale,
        text: 11 + scale,
        meta: 10 + 0.9 * scale,
        inset: 8 + 1.5 * scale,
        inner: 2 + 1.5 * scale,
        action: 18 + 2 * scale,
        bar: 3 + 0.75 * scale,
        "bar-gap": 2 + scale,
        footer: 1 + scale,
        "row-gap": 4 + scale,
        avatar: 15 + 3 * scale,
        "sale-gap": 2 + scale,
        "sale-value": 13 + 1.65 * scale,
        "logo-gap": 5 + scale,
        "pipeline-value": 15 + 2 * scale,
      };
      for (const [name, value] of Object.entries(tokens))
        element.style.setProperty("--dash-" + name, value + "px");
      element.style.setProperty("--dashboard-scale", String(scale));
      element.dataset["density"] =
        scale >= 2 ? "comfortable" : scale >= 0.75 ? "standard" : "compact";
      element.dataset["taskLimit"] = String(taskLimit);
      element.dataset["compact"] = String(compact);
    };
    const viewport = panel.closest(".crm-map-viewport");
    let signature = "";
    const geometry = () =>
      [panel.clientHeight, panel.clientWidth, Math.ceil(body.getBoundingClientRect().height)].join(
        ":",
      );
    const measure = () => {
      if (!media.matches) {
        panel.style.removeProperty("height");
        signature = "";
        return;
      }
      if (panel.clientWidth <= 0) return;
      // Right column uses its own vertical budget. A left-side toolbar does not
      // reserve the entire bottom strip; only controls intersecting this column do.
      if (viewport) {
        const bounds = panel.getBoundingClientRect();
        let bottom = viewport.getBoundingClientRect().bottom - 12;
        for (const control of viewport.querySelectorAll(
          ".map-toolbar-surface, .leaflet-control-attribution, .map-counter > div, .map-toolbar-status:not(.map-counter)",
        )) {
          observer.observe(control);
          const rect = control.getBoundingClientRect();
          if (rect.width && rect.height && rect.right > bounds.left && rect.left < bounds.right)
            bottom = Math.min(bottom, rect.top - 8);
        }
        panel.style.height = Math.max(0, Math.floor(bottom - bounds.top)) + "px";
      }
      if (panel.clientHeight <= 0 || geometry() === signature) return;
      const available = panel.clientHeight;
      const width = panel.clientWidth;
      // Each candidate is a fresh inert DOM copy of the rendered content. This avoids
      // measuring stale inherited styles or exposing intermediate density changes.
      const fit = chooseDashboardFit(available, (scale, taskLimit) => {
        const sample = panel.cloneNode(true) as HTMLDivElement;
        sample.inert = true;
        sample.setAttribute("aria-hidden", "true");
        sample.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
        Object.assign(sample.style, {
          position: "fixed",
          left: "-10000px",
          top: "0",
          width: width + "px",
          height: "auto",
          maxHeight: "none",
          visibility: "hidden",
          pointerEvents: "none",
        });
        apply(sample, { scale, taskLimit, compact: false });
        document.body.append(sample);
        const height = Math.ceil(sample.firstElementChild!.getBoundingClientRect().height);
        sample.remove();
        return height;
      });
      apply(panel, fit);
      signature = geometry();
    };
    const queue = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    // Refit on actual geometry and loaded data, including currently hidden task rows.
    const observer = new ResizeObserver(queue);
    observer.observe(panel);
    observer.observe(body);
    if (viewport) observer.observe(viewport);
    const changes = new MutationObserver(() => {
      signature = "";
      queue();
    });
    changes.observe(body, { subtree: true, childList: true, characterData: true });
    if (viewport) changes.observe(viewport, { childList: true });
    const mediaChanged = () => {
      signature = "";
      queue();
    };
    media.addEventListener("change", mediaChanged);
    measure();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      changes.disconnect();
      media.removeEventListener("change", mediaChanged);
    };
  }, []);

  return { dashboard, content };
}
