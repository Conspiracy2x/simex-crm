const integerFormat = new Intl.NumberFormat("en-IN");

const unitForms = [
  ["Piece", "Pieces"],
  ["Meter", "Meters"],
  ["Metre", "Metres"],
  ["Metric Ton", "Metric Tons"],
  ["Ton", "Tons"],
  ["Tonne", "Tonnes"],
  ["Kilogram", "Kilograms"],
  ["Cubic Meter", "Cubic Meters"],
  ["Cubic Metre", "Cubic Metres"],
  ["Square Meter", "Square Meters"],
  ["Square Metre", "Square Metres"],
  ["Set", "Sets"],
  ["Unit", "Units"],
  ["Lot", "Lots"],
  ["Bag", "Bags"],
  ["Box", "Boxes"],
  ["Bundle", "Bundles"],
  ["Pair", "Pairs"],
  ["Roll", "Rolls"],
  ["Sheet", "Sheets"],
] as const;
const unitsByLabel = new Map(
  unitForms.flatMap((forms) => forms.map((label) => [label.toLowerCase(), forms] as const)),
);

export function formatQuantity(quantity: string | null | undefined, unit?: string) {
  // Keep the database's decimal digits intact. Number conversion could round large quantities.
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(quantity?.trim() ?? "");
  if (!match) return "—";

  const [, sign, digits, decimal = ""] = match;
  const whole = BigInt(digits!);
  const fraction = decimal.replace(/0+$/, "");
  const prefix = whole === 0n && !fraction ? "" : sign;
  const value = `${prefix}${integerFormat.format(whole)}${fraction ? "." + fraction : ""}`;
  const label = unit?.trim();
  if (!label) return value;

  // Unit symbols and custom labels keep their configured spelling.
  const forms = unitsByLabel.get(label.toLowerCase());
  return `${value} ${forms ? forms[whole === 1n && !fraction ? 0 : 1] : label}`;
}
