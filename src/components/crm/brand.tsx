import { MapPinned } from "lucide-react";
import { cn } from "@/lib/utils";

export function BrandMark({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <div className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
        <MapPinned className="size-4" />
      </div>
      <div className="leading-tight">
        <div className="text-sm font-bold tracking-tight">SIMEX CRM</div>
        <div className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
          Map-first CRM
        </div>
      </div>
    </div>
  );
}

export function AuthLayout({
  children,
  title,
  subtitle,
}: {
  children: React.ReactNode;
  title: string;
  subtitle?: string;
}) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1fr_1.1fr]">
      <div className="flex min-w-0 flex-col px-4 py-6 sm:px-12 sm:py-8">
        <BrandMark />
        <div className="mx-auto flex w-full min-w-0 max-w-sm flex-1 flex-col justify-center py-8 sm:py-10">
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {subtitle && <p className="mt-1.5 text-sm text-muted-foreground">{subtitle}</p>}
          <div className="mt-8">{children}</div>
        </div>
        <p className="text-xs text-muted-foreground">
          Internal system · Access requires administrator approval
        </p>
      </div>
      <div className="relative hidden overflow-hidden bg-secondary lg:block">
        <MapBackdrop />
        <div className="absolute inset-x-10 bottom-10 rounded-xl border bg-card/90 p-6 shadow-panel backdrop-blur">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-primary">
            Construction & real estate
          </p>
          <p className="mt-2 text-lg font-semibold leading-snug">
            See every lead, territory and field team on one live map.
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            Ownership, transfers and follow-ups stay traceable, with permissions enforced in the
            database.
          </p>
        </div>
      </div>
    </div>
  );
}

function MapBackdrop() {
  const pins = [
    [18, 22, "var(--st-new)"],
    [34, 38, "var(--st-qualified)"],
    [52, 26, "var(--st-won)"],
    [64, 48, "var(--st-negotiation)"],
    [28, 60, "var(--st-visit)"],
    [72, 30, "var(--st-new)"],
    [44, 70, "var(--st-proposal)"],
    [80, 62, "var(--st-won)"],
  ] as const;
  return (
    <svg
      className="absolute inset-0 size-full"
      viewBox="0 0 100 100"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden
    >
      <defs>
        <pattern id="grid" width="6" height="6" patternUnits="userSpaceOnUse">
          <path d="M6 0H0V6" fill="none" stroke="var(--border)" strokeWidth="0.15" />
        </pattern>
      </defs>
      <rect width="100" height="100" fill="url(#grid)" />
      <path
        d="M-5 40 C 20 30, 35 55, 60 42 S 95 30, 110 45"
        fill="none"
        stroke="var(--input)"
        strokeWidth="1.4"
      />
      <path d="M30 -5 C 34 25, 26 55, 40 105" fill="none" stroke="var(--input)" strokeWidth="1" />
      <polygon
        points="14,14 46,12 50,40 20,46"
        fill="var(--primary)"
        fillOpacity="0.08"
        stroke="var(--primary)"
        strokeOpacity="0.5"
        strokeWidth="0.3"
        strokeDasharray="1 0.6"
      />
      <polygon
        points="56,40 88,36 90,70 60,74"
        fill="var(--success)"
        fillOpacity="0.08"
        stroke="var(--success)"
        strokeOpacity="0.5"
        strokeWidth="0.3"
        strokeDasharray="1 0.6"
      />
      {pins.map(([x, y, c], i) => (
        <g key={i} transform={`translate(${x} ${y})`}>
          <circle r="1.6" fill={c} stroke="var(--card)" strokeWidth="0.5" />
        </g>
      ))}
    </svg>
  );
}
