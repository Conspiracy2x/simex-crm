import { useEffect, useId, useRef, useState } from "react";
import { Loader2, MapPin } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { searchAddresses, type AddressBias, type AddressSuggestion } from "@/lib/address-search";

export function AddressAutocomplete({
  value,
  onChange,
  onSelect,
  bias,
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  onSelect: (suggestion: AddressSuggestion) => void;
  bias?: AddressBias;
  disabled?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<AddressSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [active, setActive] = useState(-1);
  const selected = useRef("");
  const cache = useRef(new Map<string, AddressSuggestion[]>());

  const biasLat = bias?.lat;
  const biasLng = bias?.lng;
  useEffect(() => {
    setSuggestions([]);
    setError("");
    setActive(-1);
    const query = value.trim();
    if (!open || disabled || query.length < 3 || value === selected.current) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    const key = `${biasLat ?? ""}:${biasLng ?? ""}:${query.toLowerCase()}`;
    const cached = cache.current.get(key);
    if (cached) {
      setSuggestions(cached);
      setLoading(false);
      return;
    }
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const result = await searchAddresses(
          query,
          controller.signal,
          biasLat !== undefined && biasLng !== undefined
            ? { bias: { lat: biasLat, lng: biasLng } }
            : {},
        );
        if (controller.signal.aborted) return;
        if (cache.current.size >= 30) cache.current.clear();
        cache.current.set(key, result);
        setSuggestions(result);
      } catch (err) {
        if (!controller.signal.aborted)
          setError(
            err instanceof Error
              ? err.message
              : "Address search is unavailable. Enter the address manually.",
          );
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 400);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [value, open, disabled, biasLat, biasLng]);

  const choose = (suggestion: AddressSuggestion) => {
    selected.current = suggestion.address;
    setOpen(false);
    onSelect(suggestion);
  };
  const expanded = open && value.trim().length >= 3 && value !== selected.current && !disabled;

  return (
    <div className="relative min-w-0">
      <Input
        id={`${id}-input`}
        role="combobox"
        aria-label="Address"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={`${id}-results`}
        aria-activedescendant={
          active >= 0 && suggestions[active] ? `${id}-option-${active}` : undefined
        }
        value={value}
        maxLength={200}
        disabled={disabled}
        autoComplete="off"
        onChange={(e) => {
          selected.current = "";
          setOpen(true);
          onChange(e.target.value);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && expanded) {
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
          }
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
            setActive((index) => {
              if (!suggestions.length) return -1;
              if (index < 0) return e.key === "ArrowDown" ? 0 : suggestions.length - 1;
              return (
                (index + (e.key === "ArrowDown" ? 1 : -1) + suggestions.length) % suggestions.length
              );
            });
          }
          if (e.key === "Enter" && expanded) {
            e.preventDefault();
            const suggestion = suggestions[active];
            if (suggestion) choose(suggestion);
          }
        }}
      />
      {expanded && (
        <div className="absolute inset-x-0 top-full z-30 mt-1 overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-panel">
          <div
            id={`${id}-results`}
            role="listbox"
            aria-label="Address suggestions"
            className="max-h-56 overflow-y-auto overscroll-contain p-1"
          >
            {suggestions.map((suggestion, index) => (
              <Button
                key={suggestion.id}
                id={`${id}-option-${index}`}
                type="button"
                variant="ghost"
                role="option"
                aria-selected={index === active}
                className={`h-auto min-h-11 w-full justify-start gap-2 whitespace-normal px-2 py-2 text-left font-normal ${index === active ? "bg-accent text-accent-foreground" : ""}`}
                onPointerDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(suggestion)}
              >
                <MapPin className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 break-words">{suggestion.address}</span>
              </Button>
            ))}
          </div>
          {loading && (
            <p
              role="status"
              className="flex items-center gap-2 px-3 py-2 text-sm text-muted-foreground"
            >
              <Loader2 className="size-4 animate-spin" /> Searching addresses…
            </p>
          )}
          {error && (
            <p role="status" className="px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}
          {!loading && !error && suggestions.length === 0 && (
            <p role="status" className="px-3 py-2 text-sm text-muted-foreground">
              No matching addresses
            </p>
          )}
          <div className="border-t px-3 py-2 text-xs text-muted-foreground">
            ©{" "}
            <a
              href="https://www.openstreetmap.org/copyright"
              target="_blank"
              rel="noreferrer"
              className="underline"
            >
              OpenStreetMap contributors
            </a>{" "}
            ·{" "}
            <a
              href="https://photon.komoot.io"
              target="_blank"
              rel="noreferrer"
              className="underline"
            >
              Photon
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
