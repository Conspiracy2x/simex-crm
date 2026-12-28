// Postgres numeric values arrive as decimal strings for secured-value display.
export function bdtMinorUnits(value: string): bigint | null {
  if (!/^-?\d+(\.\d{1,2})?$/.test(value)) return null;
  const [whole = "", fractional = ""] = value.replace(/^-/, "").split(".");
  return BigInt(whole + fractional.padEnd(2, "0")) * (value.startsWith("-") ? -1n : 1n);
}

const grouped = new Intl.NumberFormat("en-IN");
export function formatSecuredBdt(minor: bigint, exact = false): string {
  const absolute = minor < 0n ? -minor : minor;
  const divisor = exact
    ? 1n
    : absolute >= 1000000000n
      ? 10000000n
      : absolute >= 10000000n
        ? 100000n
        : 1n;
  const units = (absolute + divisor / 2n) / divisor;
  const fraction = String(units % 100n)
    .padStart(2, "0")
    .replace(/0+$/, "");
  const suffix = divisor === 1n ? "" : divisor === 100000n ? " Lakh" : " Cr";
  return (
    (minor < 0n ? "−" : "") +
    "৳" +
    grouped.format(units / 100n) +
    (fraction ? "." + fraction : "") +
    suffix
  );
}

export function securedMoney(value: string | null | undefined, exact = false) {
  const minor = bdtMinorUnits(value ?? "");
  return minor === null ? "—" : formatSecuredBdt(minor, exact);
}
