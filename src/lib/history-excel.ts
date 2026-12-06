import * as XLSX from "xlsx";
import type { HistoryImportRow } from "./history-import";

export type HistoryImportIssue = { sheet: string; row: number; reason: string };
export type HistoryExcelResult = { rows: HistoryImportRow[]; issues: HistoryImportIssue[]; total: number; sheets: number };

function digits(value: unknown): string {
  return String(value ?? "").replace(/[٠-٩۰-۹]/g, c => String(c.charCodeAt(0) - (c <= "٩" ? 1632 : 1776))).trim();
}
function dateParts(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year < 1900 || year > 9999 || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}
export function parseHistoryDate(value: unknown, date1904 = false): string | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    const parsed = XLSX.SSF.parse_date_code(value, { date1904 });
    return parsed ? dateParts(parsed.y, parsed.m, parsed.d) : null;
  }
  const text = digits(value);
  const iso = text.match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})(?:$|[T\s])/);
  if (iso) return dateParts(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const local = text.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})(?:$|\s)/);
  if (local) return dateParts(Number(local[3]) + (local[3].length === 2 ? 2000 : 0), Number(local[2]), Number(local[1]));
  const compact = text.match(/^(\d{4})(\d{2})(\d{2})$/);
  return compact ? dateParts(Number(compact[1]), Number(compact[2]), Number(compact[3])) : null;
}
export function parseHistoryNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  let text = digits(value).replace(/\s/g, "").replace(/−/g, "-").replace(/٬/g, ",").replace(/٫/g, ".");
  if (!text) return null;
  const negative = /^\(.*\)$/.test(text) || text.endsWith("-");
  if (negative) text = text.replace(/^\(|\)$|^-|-$/g, "");
  // Accept standard grouped numbers or comma decimals, never strip unknown text into a value.
  if (/^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(text)) text = text.replace(/,/g, "");
  else if (/^[+-]?\d{1,3}(\.\d{3})+,\d+$/.test(text)) text = text.replace(/\./g, "").replace(",", ".");
  else if (/^[+-]?\d+,\d{1,2}$/.test(text)) text = text.replace(",", ".");
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) return null;
  const number = Number(text);
  return Number.isFinite(number) ? (negative ? -Math.abs(number) : number) : null;
}
const aliases = {
  material: ["Material", "Material No", "Material Number", "MaterialCode", "MATNR", "رقم المادة", "المادة", "كود الصنف", "رقم الصنف"],
  name: ["Material Description", "Description", "MAKTX", "الوصف", "اسم الصنف", "وصف المادة"],
  date: ["Posting Date", "Date", "BUDAT", "التاريخ", "تاريخ", "تاريخ الترحيل", "تاريخ الحركة"],
  quantity: ["Quantity", "Qty", "Qty in Un. of Entry", "Quantity in Un. of Entry", "MENGE", "ERFMG", "الكمية"],
  amount: ["Amt.in Loc.Cur.", "Amount", "AmtinLocCur", "DMBTR", "المبلغ", "القيمة"],
  document: ["Material Document", "Document Number", "MBLNR", "رقم المستند"],
  year: ["Material Document Year", "Document Year", "MJAHR", "سنة المستند"],
  item: ["Material Document Item", "Document Item", "ZEILE", "رقم بند المستند", "بند المستند"],
};
type Column = keyof typeof aliases;
function normalized(value: unknown) { return digits(value).toLowerCase().replace(/[\s._:/()\-]/g, ""); }
function columns(cells: unknown[]): Partial<Record<Column, number>> {
  const result: Partial<Record<Column, number>> = {};
  for (const field of Object.keys(aliases) as Column[]) {
    const index = cells.findIndex(cell => aliases[field].some(alias => normalized(alias) === normalized(cell)));
    if (index !== -1) result[field] = index;
  }
  return result;
}

/** Only expand actual Excel merged cells; blank unmerged material cells are ambiguous, not guessed. */
export function parseHistoryWorkbook(workbook: XLSX.WorkBook): HistoryExcelResult {
  const result: HistoryExcelResult = { rows: [], issues: [], total: 0, sheets: 0 };
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet?.["!ref"]) continue;
    const range = XLSX.utils.decode_range(sheet["!ref"]);
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "", blankrows: true, range: 0 });
    let mapping: Partial<Record<Column, number>> | undefined;
    let headerRow = -1;
    for (let index = 0; index < matrix.length; index++) {
      const detected = columns(matrix[index] ?? []);
      if (detected.material !== undefined && detected.date !== undefined && detected.quantity !== undefined) {
        mapping = detected; headerRow = index; break;
      }
    }
    if (!mapping) {
      result.issues.push({ sheet: sheetName, row: 0, reason: "لم يتم العثور على أعمدة رقم المادة والتاريخ والكمية؛ لم تُستورد الورقة" });
      continue;
    }
    result.sheets++;
    const read = (r: number, c: number | undefined): unknown => {
      if (c === undefined) return "";
      const raw = matrix[r]?.[c] ?? "";
      if (raw !== "") return raw;
      const merge = sheet["!merges"]?.find(m => m.s.r <= r && m.e.r >= r && m.s.c <= c && m.e.c >= c && m.s.r > headerRow);
      return merge ? matrix[merge.s.r]?.[merge.s.c] ?? "" : raw;
    };
    for (let r = headerRow + 1; r <= range.e.r; r++) {
      const cells = matrix[r] ?? [];
      if (cells.every(cell => digits(cell) === "")) continue;
      const repeated = columns(cells);
      if (repeated.material !== undefined && repeated.date !== undefined && repeated.quantity !== undefined) { mapping = repeated; continue; }
      result.total++;
      const material = digits(read(r, mapping.material));
      const date = parseHistoryDate(read(r, mapping.date), Boolean(workbook.Workbook?.WBProps?.date1904));
      const quantity = parseHistoryNumber(read(r, mapping.quantity));
      const amountCell = read(r, mapping.amount);
      const amount = digits(amountCell) === "" ? 0 : parseHistoryNumber(amountCell);
      const reason = !material ? "رقم المادة فارغ وغير مدمج؛ يلزم تحديد الصنف" : !date ? "تاريخ الحركة غير صالح أو مفقود" : quantity === null ? "الكمية غير صالحة أو مفقودة" : amount === null ? "المبلغ غير صالح" : null;
      if (reason || !date || quantity === null || amount === null) {
        result.issues.push({ sheet: sheetName, row: r + 1, reason: reason ?? "بيانات الحركة غير صالحة" });
        continue;
      }
      const document = digits(read(r, mapping.document));
      const year = digits(read(r, mapping.year));
      const item = digits(read(r, mapping.item));
      result.rows.push({ material_number: material, material_name: digits(read(r, mapping.name)) || null, posting_date: date, quantity, amount,
        ...(document ? { document_number: document } : {}), ...(year ? { document_year: year } : {}), ...(item ? { document_item: item } : {}) });
    }
  }
  return result;
}
