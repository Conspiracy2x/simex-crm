import { useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMeMaybe } from "@/hooks/use-me";
import { profileAvatarOptions, visibleProfileAvatar } from "@/hooks/use-profile-avatar";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { initials } from "@/lib/crm";
import { personName } from "@/hooks/use-directory";
type P = {
  full_name?: string | null;
  email?: string | null;
  avatar_url?: string | null;
  avatar_path?: string | null;
};
export function PersonAvatar({
  person,
  className = "size-7",
  fallbackClassName,
}: {
  person: P | null | undefined;
  className?: string;
  fallbackClassName?: string;
}) {
  const me = useMeMaybe();
  const client = useQueryClient();
  const path = person?.avatar_path;
  const q = useQuery(profileAvatarOptions(me?.id ?? null, path));
  const url = visibleProfileAvatar(path, person?.avatar_url, q);
  const failed = useRef<string | undefined>(undefined);
  function recover(status: string) {
    if (status === "loaded") failed.current = undefined;
    if (status !== "error" || !url || failed.current === url) return;
    failed.current = url;
    if (path) void q.refetch();
    else {
      // Legacy URLs have no stored path to refresh; ask the authorized directory
      // for any replacement and leave the initials visible if none exists.
      void client.invalidateQueries({ queryKey: ["people"] });
      void client.invalidateQueries({ queryKey: ["me"] });
    }
  }
  return (
    <Avatar className={`shrink-0 ${className}`}>
      {url && <AvatarImage src={url} alt={personName(person)} onLoadingStatusChange={recover} />}
      <AvatarFallback className={cn("text-xs", fallbackClassName)}>
        {initials(person?.full_name, "U")}
      </AvatarFallback>
    </Avatar>
  );
}
export function PersonIdentity({ person }: { person: P | null | undefined }) {
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-2 align-middle">
      <PersonAvatar person={person} />
      <span className="min-w-0 truncate">{personName(person)}</span>
    </span>
  );
}
