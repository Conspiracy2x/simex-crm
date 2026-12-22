type Cell = string | number | Date | null | undefined;
const namespace = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const escape = (value: string) =>
  Array.from(value)
    .filter((char) => char.charCodeAt(0) >= 32 || ["\n", "\r", "\t"].includes(char))
    .join("")
    .replace(
      /[&<>"']/g,
      (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char]!,
    );

function excelColumn(index: number) {
  let label = "";
  for (let n = index + 1; n; n = Math.floor((n - 1) / 26))
    label = String.fromCharCode(65 + ((n - 1) % 26)) + label;
  return label;
}

export async function buildWorkbook(rows: Cell[][]) {
  const { zipSync, strToU8 } = await import("fflate");
  const fixed: Record<string, string> = {
    "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    "_rels/.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<workbook xmlns="${namespace}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="SIMEX CRM" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": `<styleSheet xmlns="${namespace}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`,
  };
  const cols = (rows[0] ?? [])
    .map(
      (name, i) =>
        `<col min="${i + 1}" max="${i + 1}" width="${Math.max(14, Math.min(48, String(name).length + 4))}" customWidth="1"/>`,
    )
    .join("");
  const data = rows
    .map(
      (row, i) =>
        `<row r="${i + 1}">${row
          .map((cell, j) => {
            const addr = `${excelColumn(j)}${i + 1}`;
            if (cell instanceof Date && Number.isFinite(cell.valueOf()))
              return `<c r="${addr}" s="2"><v>${cell.valueOf() / 86400000 + 25569}</v></c>`;
            if (typeof cell === "number" && Number.isFinite(cell))
              return `<c r="${addr}"><v>${cell}</v></c>`;
            return `<c r="${addr}" t="inlineStr"${i === 0 ? ' s="1"' : ""}><is><t xml:space="preserve">${escape(String(cell ?? ""))}</t></is></c>`;
          })
          .join("")}</row>`,
    )
    .join("");
  fixed["xl/worksheets/sheet1.xml"] =
    `<worksheet xmlns="${namespace}"><cols>${cols}</cols><sheetData>${data}</sheetData></worksheet>`;
  const bytes = zipSync(
    Object.fromEntries(Object.entries(fixed).map(([name, value]) => [name, strToU8(value)])),
    { level: 3 },
  );
  return new Blob([Uint8Array.from(bytes)], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}

export async function downloadWorkbook(filename: string, rows: Cell[][]) {
  const url = URL.createObjectURL(await buildWorkbook(rows));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${filename}.xlsx`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export async function readWorkbook(file: Pick<Blob, "size" | "arrayBuffer">) {
  if (file.size > 5 * 1024 * 1024) throw new Error("Choose an .xlsx file up to 5 MB");
  const { unzipSync, strFromU8 } = await import("fflate");
  let bytes = 0;
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter: (entry) => {
      if (
        !/^xl\/(worksheets\/[A-Za-z0-9_-]+\.xml|sharedStrings\.xml|workbook\.xml|_rels\/workbook\.xml\.rels)$/.test(
          entry.name,
        )
      )
        return false;
      bytes += entry.originalSize;
      if (bytes > 15 * 1024 * 1024) throw new Error("Workbook expands beyond the import limit");
      return true;
    },
  });
  const parse = (name: string) => {
    const source = files[name];
    if (!source) return null;
    const xml = strFromU8(source);
    if (/<!DOCTYPE|<!ENTITY/i.test(xml))
      throw new Error("Excel worksheet contains unsupported XML");
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    if (doc.querySelector("parsererror")) throw new Error("Excel worksheet could not be read");
    return doc;
  };
  const workbook = parse("xl/workbook.xml");
  const firstSheet = workbook?.getElementsByTagNameNS(namespace, "sheet")[0];
  const relationId = firstSheet?.getAttributeNS(
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "id",
  );
  const relations = parse("xl/_rels/workbook.xml.rels");
  const sheetRelation = [
    ...(relations?.getElementsByTagNameNS(
      "http://schemas.openxmlformats.org/package/2006/relationships",
      "Relationship",
    ) ?? []),
  ].find(
    (relation) =>
      relation.getAttribute("Id") === relationId &&
      relation.getAttribute("Type")?.endsWith("/worksheet"),
  );
  const target = sheetRelation?.getAttribute("Target");
  const path = target?.startsWith("/xl/") ? target.slice(1) : `xl/${target ?? ""}`;
  const worksheet =
    sheetRelation?.getAttribute("TargetMode") !== "External" &&
    /^xl\/worksheets\/[A-Za-z0-9_-]+\.xml$/.test(path)
      ? parse(path)
      : null;
  if (!worksheet) throw new Error("The first Excel worksheet is missing");
  const strings = [
    ...(parse("xl/sharedStrings.xml")?.getElementsByTagNameNS(namespace, "si") ?? []),
  ].map((s) => s.textContent ?? "");
  const dateOffset = ["1", "true"].includes(
    workbook?.getElementsByTagNameNS(namespace, "workbookPr")[0]?.getAttribute("date1904") ?? "",
  )
    ? 24107
    : 25569;
  const xmlRows = [...worksheet.getElementsByTagNameNS(namespace, "row")];
  if (xmlRows.length > 1001)
    throw new Error("Choose an Excel worksheet with up to 1,000 item rows");
  const cells = xmlRows.map((row) => {
    const values: Record<string, string> = {};
    for (const cell of row.getElementsByTagNameNS(namespace, "c")) {
      const column = cell.getAttribute("r")?.match(/^[A-Z]{1,3}/)?.[0];
      if (!column) continue;
      if (cell.getElementsByTagNameNS(namespace, "f").length)
        throw new Error("Replace Excel formulas with values before importing");
      const value = cell.getElementsByTagNameNS(namespace, "v")[0]?.textContent ?? "";
      const kind = cell.getAttribute("t");
      values[column] =
        kind === "s"
          ? (strings[Number(value)] ?? "")
          : kind === "inlineStr"
            ? (cell.textContent ?? "")
            : value;
    }
    return values;
  });
  const headers = cells.shift();
  if (!headers) throw new Error("The worksheet is empty");
  const columns = Object.entries(headers).filter(([, value]) => value.trim());
  const names = columns.map(([, value]) => value.trim().toLowerCase());
  if (new Set(names).size !== names.length)
    throw new Error("The worksheet has duplicate column headings");
  if (!columns.length) throw new Error("The worksheet has no column headings");
  return cells
    .filter((row) => Object.values(row).some((x) => x.trim()))
    .map((row) =>
      Object.fromEntries(
        columns.map(([column, heading]) => {
          const value = (row[column] ?? "").trim();
          const key = heading.trim().toLowerCase();
          return [
            key,
            key.endsWith("_date") && /^\d{4,6}$/.test(value)
              ? new Date((Number(value) - dateOffset) * 86400000).toISOString().slice(0, 10)
              : value,
          ];
        }),
      ),
    );
}
