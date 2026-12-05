export type HistoryImportRow = {
  material_number: string;
  material_name: string | null;
  posting_date: string;
  quantity: number;
  amount: number;
  document_number?: string;
  document_year?: string;
  document_item?: string;
};

export type StoredHistoryRow = HistoryImportRow & { id: number; row_hash: string };
type HistoryWrite = Omit<HistoryImportRow, "document_number" | "document_year" | "document_item"> & { row_hash: string };

function fingerprint(row: HistoryImportRow) {
  return JSON.stringify([row.material_number.trim(), row.posting_date, row.quantity, row.amount]);
}

async function stableHash(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

/** Document + year + line identify corrections; without these, never merge distinct same-day movements. */
export async function planHistoryImport(incoming: HistoryImportRow[], existing: StoredHistoryRow[]) {
  const byHash = new Map(existing.map(row => [row.row_hash, row]));
  const byContent = new Map<string, StoredHistoryRow>();
  for (const row of existing) {
    if (!byContent.has(fingerprint(row))) byContent.set(fingerprint(row), row);
  }
  const writes = new Map<string, HistoryWrite>();
  let duplicates = 0;
  for (const row of incoming) {
    const content = fingerprint(row);
    const hasDocumentIdentity = Boolean(row.document_number && row.document_year && row.document_item);
    const hash = await stableHash(hasDocumentIdentity
      ? JSON.stringify(["history-document-v1", row.material_number.trim(), row.document_number, row.document_year, row.document_item])
      : `history-content-v1:${content}`);
    // Reuse legacy hashes on exact matches: upgrading imports must not duplicate old records.
    const stored = byHash.get(hash) ?? byContent.get(content);
    const key = stored?.row_hash ?? hash;
    if (writes.has(key)) duplicates++;
    const previous = writes.get(key);
    writes.set(key, {
      material_number: row.material_number.trim(),
      material_name: row.material_name?.trim() || previous?.material_name || stored?.material_name || null,
      posting_date: row.posting_date,
      quantity: row.quantity,
      amount: row.amount,
      row_hash: key,
    });
  }
  const added: HistoryWrite[] = [];
  const updated: HistoryWrite[] = [];
  let unchanged = 0;
  for (const row of writes.values()) {
    const stored = byHash.get(row.row_hash);
    if (!stored) added.push(row);
    else if (fingerprint(stored) !== fingerprint(row) || stored.material_name !== row.material_name) updated.push(row);
    else unchanged++;
  }
  return { added, updated, unchanged, duplicates };
}