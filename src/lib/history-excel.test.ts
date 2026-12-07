import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { parseHistoryDate, parseHistoryNumber, parseHistoryWorkbook } from "./history-excel";
import { planHistoryImport } from "./history-import";

function workbook(data: unknown[][]) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(data), "الحركات");
  return wb;
}
const header = ["Material No.", "PostingDate", "Qty in Un. of Entry", "Amount", "Description"];

describe("HISTORY dates and amounts", () => {
  it.each(["01/03/2026 14:00", "2026.03.01", "2026-03-01T23:00:00-03:00", "٠١/٠٣/٢٠٢٦", "20260301"])("reads date %s without shifting the posting day", value => {
    expect(parseHistoryDate(value)).toBe("2026-03-01");
  });
  it("reads Excel dates and the workbook's 1904 epoch", () => {
    expect(parseHistoryDate(46082)).toBe("2026-03-01");
    expect(parseHistoryDate(44620, true)).toBe("2026-03-01");
  });
  it("rejects invalid and missing dates", () => {
    expect(parseHistoryDate("31/02/2026")).toBeNull();
    expect(parseHistoryDate("")).toBeNull();
  });
  it.each([["10-", -10], ["(10)", -10], ["1,234.50-", -1234.5], ["1.234,50", 1234.5], ["١٠٫٥-", -10.5], ["0", 0]])("preserves numeric sign %s", (value, expected) => {
    expect(parseHistoryNumber(value)).toBe(expected);
  });
  it("rejects text rather than turning it into zero", () => {
    expect(parseHistoryNumber("qty10")).toBeNull();
    expect(parseHistoryNumber("")).toBeNull();
  });
});

describe("HISTORY workbook completeness", () => {
  it("imports every data sheet, detects headers after title rows, skips repeated headers", () => {
    const wb = workbook([["Report"], header, ["000123", "01/03/2026 14:00", "10-", "200-", "Full name"], header]);
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["MATNR", "BUDAT", "MENGE", "DMBTR"], ["456", "2026.03.02", 2, 60]]), "توريد");
    const result = parseHistoryWorkbook(wb);
    expect(result.rows).toHaveLength(2);
    expect(result.sheets).toBe(2);
    expect(result.total).toBe(2);
    expect(result.rows[0]).toMatchObject({ material_number: "000123", quantity: -10, amount: -200, material_name: "Full name" });
    expect(result.issues).toHaveLength(0);
  });
  it("expands explicit merged material cells but never guesses unmerged identities", () => {
    const wb = workbook([header, ["123", "2026-03-01", 1, 10], ["", "2026-03-02", 1, 10], ["", "2026-03-03", 1, 10]]);
    wb.Sheets["الحركات"]["!merges"] = [{ s: { r: 1, c: 0 }, e: { r: 2, c: 0 } }];
    const result = parseHistoryWorkbook(wb);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[1]?.material_number).toBe("123");
    expect(result.issues).toEqual([{ sheet: "الحركات", row: 4, reason: "رقم المادة فارغ وغير مدمج؛ يلزم تحديد الصنف" }]);
  });
  it("reports invalid dates, amounts, quantities and whole unrecognized sheets", () => {
    const wb = workbook([header, ["123", "bad", 1, 10], ["123", "2026-03-01", "bad", 10], ["123", "2026-03-01", 1, "bad"]]);
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Unknown"], ["data"]]), "غير معروفة");
    const result = parseHistoryWorkbook(wb);
    expect(result.rows).toHaveLength(0);
    expect(result.issues.map(i => i.row)).toEqual([2, 3, 4, 0]);
  });
  it("retains separate identical Excel movements and avoids duplicates on reimport", async () => {
    const wb = workbook([header, ["123", "2026-03-01", 1, 10], ["123", "2026-03-01", 1, 10]]);
    const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
    const parsed = parseHistoryWorkbook(XLSX.read(buffer, { type: "buffer" })).rows;
    const first = await planHistoryImport(parsed, []);
    expect(first.added).toHaveLength(2);
    const second = await planHistoryImport(parsed, first.added.map((r, index) => ({ ...r, id: index + 1 })));
    expect(second.added).toHaveLength(0);
    expect(second.unchanged).toBe(2);
  });
});
