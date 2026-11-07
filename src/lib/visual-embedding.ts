export const IMAGE_EMBEDDING_MODEL = "google/gemini-embedding-2";
export const IMAGE_EMBEDDING_DIMENSIONS = 3072;
export const IMAGE_EMBEDDING_INSTRUCTION = "Industrial spare part. Match geometry, silhouette, connectors and component layout; disregard color, background, lighting and scale.";

export function imageEmbeddingInput(url: string) {
  return { content: [
    { type: "text", text: IMAGE_EMBEDDING_INSTRUCTION },
    { type: "image_url", image_url: { url } },
  ] };
}

export function orderedImageVectors(data: { index: number; embedding: number[] }[], count: number) {
  const ordered: (number[] | undefined)[] = Array.from({ length: count });
  for (const row of data) {
    if (!Number.isInteger(row.index) || row.index < 0 || row.index >= count || ordered[row.index] ||
        row.embedding.length !== IMAGE_EMBEDDING_DIMENSIONS || row.embedding.some((v) => !Number.isFinite(v))) {
      throw new Error("استجابة فهرس الصور غير صالحة");
    }
    ordered[row.index] = row.embedding;
  }
  return ordered.map((vector) => {
    if (!vector) throw new Error("لم تُحلل جميع الصور");
    return vector;
  });
}

export function topVisualResults<T extends { id: number; imageScore: number | null; score: number }>(results: T[]) {
  const unique = new Map(results.map((r) => [r.id, r]));
  return [...unique.values()].sort((a, b) => (b.imageScore ?? -1) - (a.imageScore ?? -1) || b.score - a.score).slice(0, 5);
}