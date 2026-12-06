// Postgres numeric values arrive as decimal strings for secured-value display.
export function bdtMinorUnits(value: string): bigint | null {
  if (!/^-?\d+(\.\d{1,2})?$/.test(value)) return null;
  const [whole = "", fractional = ""] = value.replace(/^-/, "").split(".");
  return BigInt(whole + fractional.padEnd(2, "0")) * (value.startsWith("-") ? -1n : 1n);
}

export function formatSecuredBdt(minor: bigint): string {
  const absolute = minor < 0n ? -minor : minor;
  const whole = new Intl.NumberFormat("en-IN").format(absolute / 100n);
  const cents = absolute % 100n;
  return `${minor < 0n ? "−" : ""}৳ ${whole}${cents ? "." + String(cents).padStart(2, "0") : ""}`;
}

export function securedMoney(value: string | null | undefined) {
  const minor = bdtMinorUnits(value ?? "");
  return minor === null ? "—" : formatSecuredBdt(minor);
}
