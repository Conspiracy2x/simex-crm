import { lazy, Suspense } from "react";
import { ClientOnly } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ErrorState, Loading } from "./common";

const PdfPreview = lazy(() => import("./pdf-preview"));
export function AssetPreview({ url, name, mime }: { url: string; name: string; mime: string }) {
  if (mime.startsWith("image/"))
    return <img src={url} alt={name} className="min-h-0 w-full flex-1 object-contain" />;
  if (mime === "application/pdf")
    return (
      <ClientOnly fallback={<Loading />}>
        <Suspense fallback={<Loading />}>
          <PdfPreview url={url} />
        </Suspense>
      </ClientOnly>
    );
  if (mime === "text/plain" || mime === "text/csv") return <TextPreview url={url} />;
  return (
    <p className="py-6 text-sm text-muted-foreground">
      This format cannot be previewed in your browser.
    </p>
  );
}
function TextPreview({ url }: { url: string }) {
  const q = useQuery({
    queryKey: ["asset-text-preview", url],
    queryFn: async ({ signal }) => {
      const response = await fetch(url, { signal });
      if (!response.ok) throw new Error("Could not load document preview");
      return (await response.text()).slice(0, 500_000);
    },
  });
  return q.error ? (
    <ErrorState error={q.error} />
  ) : q.isLoading ? (
    <Loading />
  ) : (
    <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-4 text-sm">
      {q.data}
    </pre>
  );
}
