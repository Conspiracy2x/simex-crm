// Match the database's decimal scales and its half-up rounding of the gross line to cents.
const grossCentsDivisor = 100_000_000n;
export const salesTotalLimit = 10n ** 24n;

function scaledDecimal(value: string, scale: number): bigint | null {
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) return null;
  const [whole = "", fractional = ""] = value.split(".");
  if (fractional.length > scale) return null;
  return BigInt(whole + fractional.padEnd(scale, "0"));
}

export function previewSalesLine(quantity: string, price: string, discount: string) {
  const qty = scaledDecimal(quantity, 6);
  const unitPrice = scaledDecimal(price, 4);
  if (
    qty === null ||
    qty <= 0n ||
    qty >= 10n ** 18n ||
    unitPrice === null ||
    unitPrice >= 10n ** 16n
  ) {
    return { total: null, discountInvalid: false };
  }
  const gross = (qty * unitPrice + grossCentsDivisor / 2n) / grossCentsDivisor;
  const reduction = scaledDecimal(discount || "0", 2);
  if (reduction === null || reduction > gross || reduction >= 10n ** 20n) {
    return { total: null, discountInvalid: true };
  }
  const total = gross - reduction;
  return { total: total < salesTotalLimit ? total : null, discountInvalid: false };
}
