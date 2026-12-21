export const PARTS_BUCKET = "parts-images";
export const DEFAULT_QUOTA_BYTES = 1024 * 1024 * 1024; // 1 GB reference default
export const MIN_QUOTA_BYTES = 1024 * 1024; // 1 MB
export const MAX_QUOTA_BYTES = 10 * 1024 * 1024 * 1024 * 1024; // 10 TB
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

export const ALLOWED_IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);

const ALLOWED_EXTENSIONS = new Set(["jpg", "jpeg", "png", "webp", "gif", "avif"]);

export type StorageThresholdLevel = "normal" | "warning" | "critical";
export type StorageFileFilter = "all" | "orphans" | "largest";

export interface StorageFileEntry {
  name: string;
  sizeBytes: number;
  mimeType: string;
  createdAt: string | null;
  updatedAt: string | null;
  linkedCount: number;
  linkedSources: string[];
  url: string;
}

export interface StorageTableStat {
  tableName: string;
  totalBytes: number;
  rowEstimate: number;
}

export interface StorageAuditLogEntry {
  id: number;
  action: string;
  target: string | null;
  actorName: string | null;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface StorageOverview {
  dbSizeBytes: number;
  dbSizeAvailable: boolean;
  bucketTotalBytes: number;
  bucketFileCount: number;
  quotaBytes: number;
  tables: StorageTableStat[];
  files: StorageFileEntry[];
  auditLogs: StorageAuditLogEntry[];
  orphanCount: number;
  orphanBytes: number;
  departmentId: string | null;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(2)} ${units[idx]}`;
}

export function computeStorageMetrics(usedBytes: number, quotaBytes: number): {
  usedBytes: number;
  quotaBytes: number;
  remainingBytes: number;
  percent: number;
  level: StorageThresholdLevel;
} {
  const safeUsed = Math.max(0, Number.isFinite(usedBytes) ? usedBytes : 0);
  const safeQuota = Math.max(1, Number.isFinite(quotaBytes) ? quotaBytes : DEFAULT_QUOTA_BYTES);
  const remainingBytes = Math.max(0, safeQuota - safeUsed);
  const percent = Number(((safeUsed / safeQuota) * 100).toFixed(1));
  const level: StorageThresholdLevel =
    percent >= 90 ? "critical" : percent >= 80 ? "warning" : "normal";
  return { usedBytes: safeUsed, quotaBytes: safeQuota, remainingBytes, percent, level };
}

/**
 * Extracts normalized storage object key from either a raw path or a Supabase
 * public URL pointing to `parts-images`. External URLs return null.
 */
export function extractStorageObjectKey(raw: string): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const marker = `/storage/v1/object/public/${PARTS_BUCKET}/`;
  const idx = trimmed.indexOf(marker);
  if (idx >= 0) {
    const rest = trimmed.slice(idx + marker.length).split(/[?#]/)[0] ?? "";
    const decoded = safeDecode(rest).replace(/^\/+/, "");
    return decoded || null;
  }
  if (/^https?:\/\//i.test(trimmed)) return null;
  const stripped = (trimmed.split(/[?#]/)[0] ?? "").replace(/^\/+/, "");
  return stripped || null;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function validateUploadFile(file: { name: string; type: string; size: number }): string | null {
  if (!file.name.trim()) return "اسم الملف غير صالح";
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return "الصيغة غير مدعومة. المسموح: JPG, PNG, WebP, GIF, AVIF";
  }
  const mime = file.type.toLowerCase();
  if (mime && !ALLOWED_IMAGE_MIMES.has(mime)) {
    return "نوع الملف غير مسموح به كصورة آمنة";
  }
  if (file.size <= 0) return "الملف فارغ";
  if (file.size > MAX_UPLOAD_BYTES) {
    return `حجم الصورة يتجاوز الحد المسموح (${formatBytes(MAX_UPLOAD_BYTES)})`;
  }
  return null;
}

export function isValidStorageObjectPath(key: string): boolean {
  if (!key || typeof key !== "string") return false;
  if (key.startsWith("/") || key.includes("\\") || key.includes("\0")) return false;
  const parts = key.split("/");
  return parts.length > 0 && parts.every((seg) => seg.length > 0 && seg !== "." && seg !== "..");
}

export function sanitizeStoragePath(folder: string, fileName: string, now = Date.now()): string {
  const safeFolder = folder
    .replace(/\\/g, "/")
    .split("/")
    .filter((s) => s && s !== "." && s !== "..")
    .map((s) => s.replace(/[^\w-]/g, "_"))
    .join("/") || "admin-uploads";
  const cleaned = fileName.replace(/\\/g, "/").split("/").pop() ?? "image.jpg";
  const parts = cleaned.split(".");
  const ext = parts.length > 1 ? (parts.pop()?.toLowerCase() ?? "jpg") : "jpg";
  const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : "jpg";
  const stem =
    parts
      .join("_")
      .replace(/[^\w-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 60) || "image";
  return `${safeFolder}/${now}-${stem}.${safeExt}`;
}

export function filterAndSortStorageFiles(
  files: StorageFileEntry[],
  query: string,
  filter: StorageFileFilter,
): StorageFileEntry[] {
  const q = query.trim().toLowerCase();
  let list = files.filter((f) => {
    if (filter === "orphans" && f.linkedCount > 0) return false;
    if (q && !f.name.toLowerCase().includes(q) && !f.mimeType.toLowerCase().includes(q)) {
      return false;
    }
    return true;
  });
  if (filter === "largest") {
    list = [...list].sort((a, b) => b.sizeBytes - a.sizeBytes);
  } else {
    list = [...list].sort((a, b) => {
      const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return tb - ta;
    });
  }
  return list;
}

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  quota_updated: "تعديل حد السعة المرجعي",
  file_uploaded: "رفع صورة جديدة",
  file_deleted: "حذف ملف",
  orphans_deleted: "حذف ملفات يتيمة",
  file_force_deleted: "حذف قسري لملف مرتبط",
};
