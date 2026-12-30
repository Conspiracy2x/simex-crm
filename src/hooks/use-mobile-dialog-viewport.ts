import { useEffect, useState, type CSSProperties } from "react";

// Keep a mobile modal within the actually visible viewport when a keyboard or browser chrome moves it.
// Desktop alignment continues to use the existing Dialog styles.
export function useMobileDialogViewport(open: boolean): CSSProperties {
  const [style, setStyle] = useState<CSSProperties>({});
  useEffect(() => {
    if (!open) return;
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () =>
      setStyle({
        "--form-vv-width": `${viewport.width}px`,
        "--form-vv-height": `${viewport.height}px`,
        "--form-vv-left": `${viewport.offsetLeft}px`,
        "--form-vv-top": `${viewport.offsetTop}px`,
      } as CSSProperties);
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, [open]);
  return style;
}
