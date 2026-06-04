import * as XLSX from "xlsx";

export function exportToExcel(rows: Record<string, any>[], filename: string, sheetName = "Sheet1") {
  if (!rows.length) {
    return false;
  }
  const ws = XLSX.utils.json_to_sheet(rows);
  // Auto-size columns
  const keys = Object.keys(rows[0]);
  ws["!cols"] = keys.map((k) => ({
    wch: Math.min(
      40,
      Math.max(k.length + 2, ...rows.map((r) => String(r[k] ?? "").length + 2)),
    ),
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  XLSX.writeFile(wb, `${filename}-${stamp}.xlsx`);
  return true;
}
