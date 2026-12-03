import { describe, expect, it } from "vitest";
import Papa from "papaparse";
import { serializeSafeCsv } from "@/lib/csv";

describe("Lead export formula protection", () => {
  it.each(["=1+1", "+1+1", "-1+1", "@SUM(1)", "\t=1+1", "\r=1+1", "\n=1+1", "  =1+1"])(
    "exports %j as literal text",
    (formula) => {
      const csv = serializeSafeCsv([{ name: formula, company: formula, phone: formula }]);
      const parsed = Papa.parse<Record<string, string>>(csv, { header: true });
      expect(parsed.data[0]?.["name"]).toBe("'" + formula);
      expect(parsed.data[0]?.["company"]).toBe("'" + formula);
      expect(parsed.data[0]?.["phone"]).toBe("'" + formula);
    },
  );
  it("preserves ordinary text and numeric amounts", () => {
    const parsed = Papa.parse<Record<string, string>>(
      serializeSafeCsv([{ name: "SIMEX Tower", value: 250000 }]),
      { header: true },
    );
    expect(parsed.data[0]?.["name"]).toBe("SIMEX Tower");
    expect(parsed.data[0]?.["value"]).toBe("250000");
  });
});
