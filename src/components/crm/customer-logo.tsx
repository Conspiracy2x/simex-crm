import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { customerLogoBucket } from "@/lib/customer-logos";
import { initials } from "@/lib/crm";
import { cn } from "@/lib/utils";

export function CustomerLogo({
  name,
  path,
  className,
}: {
  name: string;
  path?: string | null;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [nearby, setNearby] = useState(false);
  useEffect(() => {
    if (!ref.current || nearby || !path) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setNearby(true);
          observer.disconnect();
        }
      },
      { rootMargin: "160px" },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [nearby, path]);
  const query = useQuery({
    queryKey: ["crm-customer-logo-blob", path],
    enabled: !!path && nearby,
    staleTime: 60000,
    queryFn: async () => {
      const { data, error } = await customerLogoBucket().download(path!);
      if (error) throw error;
      return data;
    },
  });
  const [image, setImage] = useState<{ path: string; url: string } | null>(null);
  const [failed, setFailed] = useState("");
  useEffect(() => {
    if (!path || !query.data) return;
    const url = URL.createObjectURL(query.data);
    setImage({ path, url });
    return () => URL.revokeObjectURL(url);
  }, [path, query.data]);
  return (
    <span
      aria-hidden="true"
      ref={ref}
      className={cn(
        "inline-grid size-8 shrink-0 place-items-center overflow-hidden rounded-md border bg-muted text-[10px] font-semibold text-foreground",
        className,
      )}
    >
      {image?.path === path && image?.url && failed !== path ? (
        <img
          alt=""
          loading="lazy"
          decoding="async"
          className="size-full object-contain"
          src={image.url}
          onError={() => setFailed(path ?? "")}
        />
      ) : (
        initials(name)
      )}
    </span>
  );
}
