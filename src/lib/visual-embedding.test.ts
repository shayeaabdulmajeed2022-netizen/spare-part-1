import { describe, it, expect } from "vitest";
import { IMAGE_EMBEDDING_DIMENSIONS, imageEmbeddingInput, orderedImageVectors, topVisualResults } from "./visual-embedding";

describe("visual retrieval rules", () => {
  it("returns exactly the best five visually ranked unique materials", () => {
    const rows = Array.from({ length: 8 }, (_, id) => ({ id, imageScore: id / 10, score: 1 - id / 10 }));
    expect(topVisualResults([...rows, rows[7]]).map((x) => x.id)).toEqual([7, 6, 5, 4, 3]);
  });
  it("uses image content without a material name or OCR query", () => {
    const input = imageEmbeddingInput("data:image/jpeg;base64,actual-content");
    expect(input.content[1]).toEqual({ type: "image_url", image_url: { url: "data:image/jpeg;base64,actual-content" } });
  });
  it("keeps all full-size image embeddings and aligns them by response index", () => {
    const first = Array(IMAGE_EMBEDDING_DIMENSIONS).fill(0.1);
    const second = Array(IMAGE_EMBEDDING_DIMENSIONS).fill(0.2);
    expect(orderedImageVectors([{ index: 1, embedding: second }, { index: 0, embedding: first }], 2)).toEqual([first, second]);
    expect(() => orderedImageVectors([{ index: 0, embedding: first }], 2)).toThrow();
  });
});