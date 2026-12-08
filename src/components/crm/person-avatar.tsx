import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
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
  const path = person?.avatar_path;
  const q = useQuery({
    queryKey: ["avatar", path],
    enabled: !!path,
    staleTime: 10 * 60000,
    queryFn: async () => {
      if (!path) return null;
      // Download with the signed-in session (checked by storage rules each time)
      // instead of issuing a reusable signed link.
      const { data, error } = await supabase.storage.from("profile-pictures").download(path);
      if (error) throw error;
      return URL.createObjectURL(data);
    },
  });
  useEffect(() => {
    const u = q.data;
    return () => {
      if (u) setTimeout(() => URL.revokeObjectURL(u), 60000);
    };
  }, [q.data]);
  const url = q.data ?? person?.avatar_url;
  return (
    <Avatar className={`shrink-0 ${className}`}>
      {url && <AvatarImage src={url} alt={personName(person)} />}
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
