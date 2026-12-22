import { describe, expect, it } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { buildWorkbook, readWorkbook } from "@/lib/crm-excel";

describe("CRM Excel workbook round trips", () => {
  it("preserves typed numbers, original dates, identifiers and literal formula-like text", async () => {
    const workbook = await buildWorkbook([
      ["import_key", "order_date", "product_code", "quantity", "unit_price", "remarks"],
      ["0007", new Date("2026-01-25T00:00:00Z"), "SHEET-A", 2.125, 3500.25, "=1+1 & note"],
    ]);
    const cells = await readWorkbook(workbook);
    expect(cells).toEqual([
      {
        import_key: "0007",
        order_date: "2026-01-25",
        product_code: "SHEET-A",
        quantity: "2.125",
        unit_price: "3500.25",
        remarks: "=1+1 & note",
      },
    ]);
    const xml = strFromU8(
      unzipSync(new Uint8Array(await workbook.arrayBuffer()))["xl/worksheets/sheet1.xml"]!,
    );
    expect(xml).toContain('<c r="D2"><v>2.125</v></c>');
    expect(xml).toContain("=1+1 &amp; note");
    expect(xml).not.toContain("<f>");
  });

  it("uses the workbook sheet relationship and rejects duplicate headers", async () => {
    const file = await buildWorkbook([
      ["code", "name"],
      ["SP-22", "Sheet pile"],
    ]);
    const parts = unzipSync(new Uint8Array(await file.arrayBuffer()));
    parts["xl/worksheets/sheet7.xml"] = parts["xl/worksheets/sheet1.xml"]!;
    delete parts["xl/worksheets/sheet1.xml"];
    parts["xl/_rels/workbook.xml.rels"] = strToU8(
      strFromU8(parts["xl/_rels/workbook.xml.rels"]!).replace("sheet1.xml", "sheet7.xml"),
    );
    expect(await readWorkbook(new Blob([Uint8Array.from(zipSync(parts))]))).toEqual([
      { code: "SP-22", name: "Sheet pile" },
    ]);
    const duplicate = await buildWorkbook([
      ["code", "Code"],
      ["A", "B"],
    ]);
    await expect(readWorkbook(duplicate)).rejects.toThrow("duplicate column headings");
  });
});
