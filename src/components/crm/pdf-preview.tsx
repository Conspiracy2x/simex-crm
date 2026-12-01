import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { ChevronLeft, ChevronRight, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorState, Loading } from "./common";

// PDF.js loads only after hydration; PDFs render on mobile without browser plugins.
export default function PdfPreview({ url }: { url: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(0);
  const [error, setError] = useState<unknown>(null);
  const [rendering, setRendering] = useState(false);
  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => setWidth(entries[0]?.contentRect.width ?? 0));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    let cancelled = false;
    let task: { destroy: () => Promise<void> } | undefined;
    setDocument(null);
    setPage(1);
    setError(null);
    void import("pdfjs-dist")
      .then(async (pdfjs) => {
        if (cancelled) return;
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
        const loading = pdfjs.getDocument({ url });
        task = loading;
        const doc = await loading.promise;
        if (!cancelled) setDocument(doc);
      })
      .catch((e) => {
        if (!cancelled) setError(e);
      });
    return () => {
      cancelled = true;
      void task?.destroy();
    };
  }, [url]);
  useEffect(() => {
    const el = canvas.current;
    if (!document || !el || width < 1) return;
    let cancelled = false;
    let task: { cancel: () => void } | undefined;
    setRendering(true);
    void document
      .getPage(page)
      .then((pdfPage) => {
        if (cancelled) return;
        const ctx = el.getContext("2d");
        if (!ctx) return;
        const base = pdfPage.getViewport({ scale: 1 });
        const scale = Math.max(0.1, (width - 24) / base.width) * zoom;
        const viewport = pdfPage.getViewport({ scale });
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        el.width = Math.floor(viewport.width * ratio);
        el.height = Math.floor(viewport.height * ratio);
        el.style.width = `${viewport.width}px`;
        el.style.height = `${viewport.height}px`;
        const render = pdfPage.render({
          canvas: el,
          canvasContext: ctx,
          viewport,
          transform: [ratio, 0, 0, ratio, 0, 0],
        });
        task = render;
        return render.promise;
      })
      .then(() => {
        if (!cancelled) setRendering(false);
      })
      .catch((e) => {
        if (!cancelled && e.name !== "RenderingCancelledException") {
          setError(e);
          setRendering(false);
        }
      });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [document, page, zoom, width]);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex shrink-0 items-center justify-center gap-1 border-b pb-2">
        <Button
          size="icon"
          variant="ghost"
          title="Previous page"
          aria-label="Previous PDF page"
          disabled={!document || page <= 1}
          onClick={() => setPage((p) => p - 1)}
        >
          <ChevronLeft />
        </Button>
        <span className="min-w-16 text-center text-xs tabular-nums">
          {page} / {document?.numPages ?? "—"}
        </span>
        <Button
          size="icon"
          variant="ghost"
          title="Next page"
          aria-label="Next PDF page"
          disabled={!document || page >= document.numPages}
          onClick={() => setPage((p) => p + 1)}
        >
          <ChevronRight />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          title="Zoom out"
          aria-label="Zoom PDF out"
          disabled={zoom <= 0.5}
          onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}
        >
          <Minus />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          title="Zoom in"
          aria-label="Zoom PDF in"
          disabled={zoom >= 2}
          onClick={() => setZoom((z) => Math.min(2, z + 0.25))}
        >
          <Plus />
        </Button>
      </div>
      <div
        ref={container}
        className="relative min-h-0 flex-1 overflow-auto bg-muted p-3"
        aria-busy={rendering || !document}
      >
        {error ? (
          <ErrorState error={error} />
        ) : (
          <>
            {!document && <Loading label="Loading PDF��" />}
            <canvas ref={canvas} aria-label={`PDF page ${page}`} className="mx-auto" />
          </>
        )}
      </div>
    </div>
  );
}
