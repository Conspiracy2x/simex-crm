import Papa from "papaparse";

/** Neutralize spreadsheet formulas, including prefixes hidden behind whitespace. */
export function serializeSafeCsv(rows: Record<string, unknown>[]): string {
  return Papa.unparse(rows, { escapeFormulae: /^[\s]*[=+\-@]|^[\t\r\n]/ });
}
