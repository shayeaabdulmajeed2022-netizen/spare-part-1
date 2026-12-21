import { describe, expect, it } from "vitest";
import {
  computeStorageMetrics,
  extractStorageObjectKey,
  filterAndSortStorageFiles,
  formatBytes,
  isValidStorageObjectPath,
  sanitizeStoragePath,
  validateUploadFile,
  type StorageFileEntry,
} from "./storage-utils";

const sampleFiles: StorageFileEntry[] = [
  {
    name: "materials/1/small.jpg",
    sizeBytes: 12_000,
    mimeType: "image/jpeg",
    createdAt: "2026-01-01T10:00:00Z",
    updatedAt: null,
    linkedCount: 1,
    linkedSources: ["materials"],
    url: "https://example.supabase.co/storage/v1/object/public/parts-images/materials/1/small.jpg",
  },
  {
    name: "admin-uploads/orphan-big.png",
    sizeBytes: 4_500_000,
    mimeType: "image/png",
    createdAt: "2026-02-01T10:00:00Z",
    updatedAt: null,
    linkedCount: 0,
    linkedSources: [],
    url: "https://example.supabase.co/storage/v1/object/public/parts-images/admin-uploads/orphan-big.png",
  },
  {
    name: "indents/9/medium.webp",
    sizeBytes: 900_000,
    mimeType: "image/webp",
    createdAt: "2026-03-01T10:00:00Z",
    updatedAt: null,
    linkedCount: 2,
    linkedSources: ["indents"],
    url: "https://example.supabase.co/storage/v1/object/public/parts-images/indents/9/medium.webp",
  },
];

describe("storage-utils", () => {
  it("formats bytes cleanly across units", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1024)).toBe("1.00 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.00 MB");
    expect(formatBytes(2 * 1024 * 1024 * 1024)).toBe("2.00 GB");
  });

  it("computes remaining space and 80%/90% warning thresholds", () => {
    expect(computeStorageMetrics(500, 1000)).toMatchObject({
      remainingBytes: 500,
      percent: 50,
      level: "normal",
    });
    expect(computeStorageMetrics(800, 1000)).toMatchObject({
      remainingBytes: 200,
      percent: 80,
      level: "warning",
    });
    expect(computeStorageMetrics(920, 1000)).toMatchObject({
      remainingBytes: 80,
      percent: 92,
      level: "critical",
    });
    expect(computeStorageMetrics(1200, 1000)).toMatchObject({
      remainingBytes: 0,
      percent: 120,
      level: "critical",
    });
  });

  it("extracts object keys from raw keys and public URLs only", () => {
    expect(extractStorageObjectKey("materials/12/a.jpg")).toBe("materials/12/a.jpg");
    expect(
      extractStorageObjectKey(
        "https://abc.supabase.co/storage/v1/object/public/parts-images/materials/12/my%20pic.png?t=1",
      ),
    ).toBe("materials/12/my pic.png");
    expect(extractStorageObjectKey("https://external.example.com/photo.jpg")).toBeNull();
    expect(extractStorageObjectKey("")).toBeNull();
  });

  it("validates upload files and rejects unsafe formats or oversized files", () => {
    expect(validateUploadFile({ name: "part.jpg", type: "image/jpeg", size: 50_000 })).toBeNull();
    expect(validateUploadFile({ name: "part.webp", type: "image/webp", size: 50_000 })).toBeNull();
    expect(validateUploadFile({ name: "xss.svg", type: "image/svg+xml", size: 1000 })).toBeTruthy();
    expect(validateUploadFile({ name: "evil.html", type: "text/html", size: 1000 })).toBeTruthy();
    expect(validateUploadFile({ name: "fake.jpg", type: "text/html", size: 1000 })).toBeTruthy();
    expect(validateUploadFile({ name: "huge.png", type: "image/png", size: 20 * 1024 * 1024 })).toBeTruthy();
  });

  it("blocks path traversal in object paths and sanitizes upload names", () => {
    expect(isValidStorageObjectPath("materials/1/a.jpg")).toBe(true);
    expect(isValidStorageObjectPath("../secret.jpg")).toBe(false);
    expect(isValidStorageObjectPath("materials/../../etc/passwd")).toBe(false);
    expect(isValidStorageObjectPath("/leading/slash.jpg")).toBe(false);
    expect(sanitizeStoragePath("../evil", "../../my photo!!.png", 123)).toBe(
      "evil/123-my_photo.png",
    );
  });

  it("filters orphans and sorts by largest or newest", () => {
    expect(filterAndSortStorageFiles(sampleFiles, "", "orphans").map((f) => f.name)).toEqual([
      "admin-uploads/orphan-big.png",
    ]);
    expect(filterAndSortStorageFiles(sampleFiles, "", "largest").map((f) => f.name)).toEqual([
      "admin-uploads/orphan-big.png",
      "indents/9/medium.webp",
      "materials/1/small.jpg",
    ]);
    expect(filterAndSortStorageFiles(sampleFiles, "medium", "all").map((f) => f.name)).toEqual([
      "indents/9/medium.webp",
    ]);
  });
});
