export function usableCustomerName(value?: string | null) {
  const name = value?.trim();
  return name && !/^(none|null|undefined|n\/a|[-—])$/i.test(name) ? name : null;
}

export function linkedCustomerName(
  lead?: { company_name?: string | null; name?: string | null } | null,
) {
  return usableCustomerName(lead?.company_name) ?? usableCustomerName(lead?.name);
}

/** Derive generated visit titles from authorized linked customer data without rewriting history. */
export function displayTaskTitle(
  task: { title: string; kind: string; visit_purpose?: string | null },
  customer?: string | null,
) {
  if (task.kind !== "site_visit") return task.title;
  const cleanCustomer = usableCustomerName(customer);
  const generated = /^Visit\s+(.+?)\s+[·—–-]\s+(.+)$/i.exec(task.title);
  if (!generated) return task.title;
  const purpose = task.visit_purpose?.trim() || generated[2];
  if (!purpose) return task.title;
  return "Visit " + (cleanCustomer ?? "customer") + " — " + purpose;
}
