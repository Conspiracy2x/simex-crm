import type { Person } from "@/hooks/use-directory";
import type { Me } from "@/hooks/use-me";

/** The current session's effective role takes precedence over an older directory snapshot. */
export function mapDirectory(
  people: readonly Person[],
  me: Pick<Me, "id" | "profile" | "role">,
): Person[] {
  const self = { ...me.profile, role: me.role };
  return people.some((p) => p.id === me.id)
    ? people.map((p) => (p.id === me.id ? { ...p, role: me.role } : p))
    : [...people, self];
}

export function mapProfileGroups(
  people: readonly Person[],
  reporting: ReadonlyMap<string, string | null>,
  managerFilter: string | null,
) {
  const scoped = people.filter((p) => p.status === "active" && reporting.has(p.id));
  const managers = scoped.filter((p) => p.role === "manager");
  const admins = scoped.filter((p) => p.role === "admin" && !managerFilter);
  const employees = scoped.filter(
    (p) => p.role === "employee" && (!managerFilter || reporting.get(p.id) === managerFilter),
  );
  return { managers, admins, employees };
}
