import { describe, expect, it } from "vitest";
import { planHistoryImport, type HistoryImportRow } from "./history-import";

const receipt: HistoryImportRow = { material_number: "130001", material_name: "Pump", posting_date: "2026-12-05", quantity: 5, amount: 100 };

describe("incremental HISTORY Excel import", () => {
  it("preserves identical movements and reuses an existing legacy hash", async () => {
    const plan = await planHistoryImport([receipt, receipt], [{ ...receipt, id: 1, row_hash: "old-timestamp-hash" }]);
    expect(plan.added).toHaveLength(1);
    expect(plan.updated).toHaveLength(0);
    expect(plan.unchanged).toBe(1);
    expect(plan.duplicates).toBe(0);
  });
  it("updates an existing name without replacing its identity", async () => {
    const plan = await planHistoryImport([{ ...receipt, material_name: "Full pump name" }], [{ ...receipt, id: 1, row_hash: "legacy" }]);
    expect(plan.updated).toEqual([{ ...receipt, material_name: "Full pump name", row_hash: "legacy", id: 1 }]);
    expect(plan.added).toHaveLength(0);
  });
  it("adds new movements and leaves absent historical movements untouched", async () => {
    const old = { ...receipt, posting_date: "2024-01-01", id: 2, row_hash: "old" };
    const plan = await planHistoryImport([receipt], [old]);
    expect(plan.added).toHaveLength(1);
    expect(plan.updated).toHaveLength(0);
    expect(old.posting_date).toBe("2024-01-01");
    expect(Object.keys(plan)).not.toContain("deleted");
  });
  it("updates quantity and amount for the same complete document identity", async () => {
    const documented = { ...receipt, document_number: "50001", document_year: "2026", document_item: "1" };
    const first = await planHistoryImport([documented], []);
    const stored = first.added[0];
    if (!stored) throw new Error("Missing initial import");
    const second = await planHistoryImport([{ ...documented, quantity: 8, amount: 160 }], [{ ...stored, id: 1 }]);
    expect(second.added).toHaveLength(0);
    expect(second.updated[0]?.quantity).toBe(8);
    expect(second.updated[0]?.amount).toBe(160);
  });
  it("keeps distinct same-day movements when there is no document identity", async () => {
    const plan = await planHistoryImport([receipt, { ...receipt, quantity: -2, amount: -40 }], []);
    expect(plan.added).toHaveLength(2);
  });
  it("adopts document identity on legacy rows so later corrections do not duplicate them", async () => {
    const documented = { ...receipt, document_number: "50001", document_year: "2026", document_item: "1" };
    const first = await planHistoryImport([documented], [{ ...receipt, id: 1, row_hash: "legacy" }]);
    expect(first.added).toHaveLength(0);
    const adopted = first.updated[0];
    if (!adopted) throw new Error("Missing document identity update");
    const second = await planHistoryImport([{ ...documented, amount: 200 }], [{ ...adopted, id: 1 }]);
    expect(second.added).toHaveLength(0);
    expect(second.updated[0]?.amount).toBe(200);
  });
  it("keeps different documented movements even when their contents match", async () => {
    const documented = { ...receipt, document_number: "50001", document_year: "2026", document_item: "1" };
    const first = await planHistoryImport([documented], []);
    const stored = first.added[0];
    if (!stored) throw new Error("Missing initial document");
    const second = await planHistoryImport([{ ...documented, document_number: "50002" }], [{ ...stored, id: 1 }]);
    expect(second.added).toHaveLength(1);
    expect(second.updated).toHaveLength(0);
  });
  it("does not erase existing names when Excel cells are blank", async () => {
    const plan = await planHistoryImport([{ ...receipt, material_name: null }], [{ ...receipt, id: 1, row_hash: "legacy" }]);
    expect(plan.updated).toHaveLength(0);
    expect(plan.unchanged).toBe(1);
  });
  it("produces stable keys independent of file order or repeated imports", async () => {
    const first = await planHistoryImport([receipt], []);
    const second = await planHistoryImport([receipt], []);
    expect(first.added[0]?.row_hash).toBe(second.added[0]?.row_hash);
    expect(first.added[0]?.row_hash.length).toBe(64);
  });
});

describe("HISTORY occurrence reconciliation", () => {
  it("keeps three identical lines and adds nothing when reimported in different order", async () => {
    const other = { ...receipt, quantity: -2, amount: -40 };
    const first = await planHistoryImport([receipt, receipt, other, receipt], []);
    expect(first.added).toHaveLength(4);
    expect(new Set(first.added.map(r => r.row_hash)).size).toBe(4);
    const second = await planHistoryImport([other, receipt, receipt, receipt], first.added.map((r, index) => ({ ...r, id: index + 1 })));
    expect(second.added).toHaveLength(0);
    expect(second.updated).toHaveLength(0);
    expect(second.unchanged).toBe(4);
  });
  it("does not collapse multiple legacy rows or delete absent occurrences", async () => {
    const existing = [1, 2, 3].map(id => ({ ...receipt, id, row_hash: `legacy-${id}` }));
    const plan = await planHistoryImport([receipt, receipt], existing);
    expect(plan.added).toHaveLength(0);
    expect(plan.unchanged).toBe(2);
    expect(plan.updated).toHaveLength(0);
    expect(Object.keys(plan)).not.toContain("deleted");
  });
  it("treats a repeated complete document as one movement", async () => {
    const row = { ...receipt, document_number: "50001", document_year: "2026", document_item: "1" };
    const plan = await planHistoryImport([row, row], []);
    expect(plan.added).toHaveLength(1);
    expect(plan.duplicates).toBe(1);
  });
});
