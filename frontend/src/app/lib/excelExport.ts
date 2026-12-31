export type ExcelCell = string | number | boolean | null | undefined;

export type ExcelSheetInput = {
  name: string;
  headers: string[];
  rows: ExcelCell[][];
};

const TEXT_HEADER_PATTERN =
  /\b(phone|telephone|mobile|pan|aadhaar|account\s*no|account\s*number|loan\s*account|member\s*code|customer\s*id|loan\s*id|agreement|ifsc|pin\s*code|pincode|dob|utr|ref|reference|transaction\s*id|s\.\s*no\.?)\b/i;

const NUMERIC_HEADER_PATTERN =
  /\b(amount|principal|disbursement|disbursed|repayment|paid|balance|outstanding|due|fee|fees|gst|interest|dpd|days|tenure|rate|percent|pct|count|total|collected|received|booked|accrued|net|gross|profit|revenue|penalty)\b/i;

function sanitizeSheetName(name: string, fallback = "Sheet1"): string {
  const cleaned = String(name || fallback)
    .replace(/[\\/?*[\]:]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (cleaned || fallback).slice(0, 31);
}

function normalizeCellValue(header: string, raw: ExcelCell): { v: string | number; t: "s" | "n" } {
  if (raw === null || raw === undefined) {
    return { v: "", t: "s" };
  }

  if (typeof raw === "number") {
    return Number.isFinite(raw) ? { v: raw, t: "n" } : { v: "", t: "s" };
  }

  if (typeof raw === "boolean") {
    return { v: raw ? "Yes" : "No", t: "s" };
  }

  // Strip CSV-era tab prefix hacks used previously to stop Excel scientific notation
  const str = String(raw).replace(/^\t+/, "").trim();
  if (!str || str === "-") {
    return { v: str, t: "s" };
  }

  // Always preserve identifier columns (phone, PAN, Aadhaar, account numbers, UTR, etc.) as text
  if (TEXT_HEADER_PATTERN.test(header)) {
    return { v: str, t: "s" };
  }

  // Convert currency / formatted numbers in numeric columns into real Excel numbers
  if (NUMERIC_HEADER_PATTERN.test(header)) {
    const cleaned = str.replace(/[₹,\s]/g, "");
    if (/^-?\d+(\.\d+)?$/.test(cleaned)) {
      const parsed = Number(cleaned);
      if (Number.isFinite(parsed)) {
        return { v: parsed, t: "n" };
      }
    }
  }

  return { v: str, t: "s" };
}

function buildWorksheet(XLSX: typeof import("xlsx"), sheet: ExcelSheetInput) {
  const headers = sheet.headers.map((h) => String(h ?? ""));
  const colWidths = headers.map((h) => Math.max(12, Math.min(44, h.length + 4)));

  const ws: Record<string, any> = {};
  const totalRows = sheet.rows.length + 1;
  const totalCols = Math.max(1, headers.length);

  // Header row (always explicit string)
  headers.forEach((header, colIdx) => {
    const addr = XLSX.utils.encode_cell({ r: 0, c: colIdx });
    ws[addr] = { t: "s", v: header };
  });

  // Data rows (typed numbers for numeric columns so SUM/formulas work natively in Excel)
  sheet.rows.forEach((row, rowIdx) => {
    headers.forEach((header, colIdx) => {
      const cell = normalizeCellValue(header, row[colIdx]);
      const addr = XLSX.utils.encode_cell({ r: rowIdx + 1, c: colIdx });
      ws[addr] = cell.t === "n"
        ? { t: "n", v: cell.v }
        : { t: "s", v: cell.v };

      const displayLen = String(cell.v ?? "").length + 2;
      if (displayLen > colWidths[colIdx]) {
        colWidths[colIdx] = Math.min(46, displayLen);
      }
    });
  });

  ws["!ref"] = XLSX.utils.encode_range({
    s: { r: 0, c: 0 },
    e: { r: Math.max(0, totalRows - 1), c: totalCols - 1 },
  });
  ws["!cols"] = colWidths.map((wch) => ({ wch }));
  ws["!autofilter"] = { ref: ws["!ref"] };

  return ws;
}

export async function exportWorkbookToExcel(
  filenameBase: string,
  sheets: ExcelSheetInput[],
): Promise<void> {
  const XLSX = await import("xlsx");
  const workbook = XLSX.utils.book_new();
  const usedNames = new Set<string>();

  sheets.forEach((sheet, idx) => {
    let sheetName = sanitizeSheetName(sheet.name, `Sheet${idx + 1}`);
    let suffix = 2;
    while (usedNames.has(sheetName.toLowerCase())) {
      const tail = ` ${suffix++}`;
      sheetName = `${sheetName.slice(0, 31 - tail.length)}${tail}`;
    }
    usedNames.add(sheetName.toLowerCase());
    XLSX.utils.book_append_sheet(workbook, buildWorksheet(XLSX, sheet), sheetName);
  });

  const safeFile = filenameBase.replace(/\.xlsx$/i, "").replace(/\.csv$/i, "");
  XLSX.writeFile(workbook, `${safeFile}.xlsx`);
}

export async function exportToExcel(
  filenameBase: string,
  sheetName: string,
  headers: string[],
  rows: ExcelCell[][],
): Promise<void> {
  return exportWorkbookToExcel(filenameBase, [{ name: sheetName, headers, rows }]);
}
