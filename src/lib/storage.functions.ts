import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  ALLOWED_IMAGE_MIMES,
  DEFAULT_QUOTA_BYTES,
  MAX_QUOTA_BYTES,
  MAX_UPLOAD_BYTES,
  MIN_QUOTA_BYTES,
  PARTS_BUCKET,
  extractStorageObjectKey,
  isValidStorageObjectPath,
  sanitizeStoragePath,
  validateUploadFile,
  type StorageAuditLogEntry,
  type StorageFileEntry,
  type StorageOverview,
  type StorageTableStat,
} from "./storage-utils";

const overviewSchema = z.object({
  departmentId: z.string().uuid().nullable().optional(),
});

const quotaSchema = z.object({
  departmentId: z.string().uuid(),
  quotaBytes: z.number().int().min(MIN_QUOTA_BYTES).max(MAX_QUOTA_BYTES),
});

const uploadSchema = z.object({
  departmentId: z.string().uuid().nullable().optional(),
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().min(1).max(100),
  base64: z.string().min(1).max(Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 16),
});

const deleteSchema = z.object({
  departmentId: z.string().uuid().nullable().optional(),
  names: z.array(z.string().min(1).max(500)).min(1).max(200),
  confirmLinked: z.boolean().optional().default(false),
  mode: z.enum(["selected", "orphans"]).optional().default("selected"),
});

type AuthContext = {
  supabase: {
    rpc: (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
    from: (table: string) => {
      select: (cols: string) => {
        eq: (col: string, val: unknown) => {
          maybeSingle: () => Promise<{ data: Record<string, unknown> | null; error: { message: string } | null }>;
          eq: (col2: string, val2: unknown) => {
            maybeSingle: () => Promise<{ data: Record<string, unknown> | null; error: { message: string } | null }>;
          };
        };
      };
    };
  };
  userId: string;
};

type DynamicDbClient = {
  rpc: (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
  from: (table: string) => {
    select: (cols: string) => {
      range: (from: number, to: number) => Promise<{ data: Array<Record<string, unknown>> | null; error: { message: string } | null }>;
      eq: (col: string, val: unknown) => {
        maybeSingle: () => Promise<{ data: Record<string, unknown> | null; error: { message: string } | null }>;
      };
      order: (col: string, opts?: { ascending?: boolean }) => {
        limit: (n: number) => Promise<{ data: Array<Record<string, unknown>> | null; error: { message: string } | null }>;
      };
    };
    upsert: (values: Record<string, unknown>, opts?: { onConflict?: string }) => Promise<{ error: { message: string } | null }>;
    insert: (values: Record<string, unknown>) => Promise<{ error: { message: string } | null }>;
  };
  storage: {
    from: (bucket: string) => {
      list: (
        path?: string,
        opts?: { limit?: number; offset?: number; sortBy?: { column: string; order: string } },
      ) => Promise<{
        data: Array<{
          name: string;
          id?: string | null;
          created_at?: string | null;
          updated_at?: string | null;
          metadata?: Record<string, unknown> | null;
        }> | null;
        error: { message: string } | null;
      }>;
      getPublicUrl: (key: string) => { data: { publicUrl: string } };
      upload: (
        path: string,
        body: Buffer,
        opts: { contentType: string; upsert: boolean },
      ) => Promise<{ error: { message: string } | null }>;
      remove: (paths: string[]) => Promise<{ data: unknown; error: { message: string } | null }>;
    };
  };
};

async function requireStorageAdmin(context: AuthContext) {
  const { data: superAdmin, error: saErr } = await context.supabase.rpc("is_super_admin", {
    _user_id: context.userId,
  });
  if (saErr) throw new Error("تعذر التحقق من صلاحيات المسؤول");

  let isRoleAdmin = false;
  let hasStoragePerm = false;
  if (superAdmin !== true) {
    const { data: roleRow } = await context.supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", context.userId)
      .maybeSingle();
    const roleVal = typeof roleRow?.role === "string" ? roleRow.role.toLowerCase() : "";
    isRoleAdmin = roleVal === "super_admin" || roleVal === "admin";

    if (!isRoleAdmin) {
      const { data: permRow } = await context.supabase
        .from("user_permissions")
        .select("permission")
        .eq("user_id", context.userId)
        .eq("permission", "storage_manage")
        .maybeSingle();
      hasStoragePerm = Boolean(permRow);
    }
  }

  if (superAdmin !== true && !isRoleAdmin && !hasStoragePerm) {
    throw new Error("الوصول إلى قسم التخزين مقتصر على المسؤول (Admin) فقط");
  }

  const { data: prof } = await context.supabase
    .from("profiles")
    .select("full_name,username,email")
    .eq("id", context.userId)
    .maybeSingle();
  const actorName = String(prof?.full_name || prof?.username || prof?.email || "admin");

  return { userId: context.userId, actorName };
}

function detectImageMimeFromMagicBytes(buf: Buffer): string | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  if (buf.length >= 6) {
    const head = buf.subarray(0, 6).toString("ascii");
    if (head === "GIF87a" || head === "GIF89a") return "image/gif";
  }
  if (
    buf.length >= 12 &&
    buf.subarray(4, 8).toString("ascii") === "ftyp" &&
    ["avif", "avis", "mif1"].includes(buf.subarray(8, 12).toString("ascii"))
  ) {
    return "image/avif";
  }
  return null;
}

async function collectLinkedImageRefs(admin: DynamicDbClient): Promise<Map<string, { count: number; sources: Set<string> }>> {
  const refs = new Map<string, { count: number; sources: Set<string> }>();
  const record = (raw: unknown, source: string) => {
    let list: unknown = raw;
    if (typeof list === "string") {
      try {
        list = JSON.parse(list);
      } catch {
        list = [];
      }
    }
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (typeof item !== "string") continue;
      const key = extractStorageObjectKey(item);
      if (!key) continue;
      const cur = refs.get(key) ?? { count: 0, sources: new Set<string>() };
      cur.count += 1;
      cur.sources.add(source);
      refs.set(key, cur);
    }
  };

  for (const table of ["materials", "indents"] as const) {
    for (let start = 0; ; start += 1000) {
      const { data, error } = await admin.from(table).select("images").range(start, start + 999);
      if (error) throw new Error(`تعذر فحص ارتباطات جدول ${table}`);
      const rows = data ?? [];
      for (const row of rows) record(row["images"], table);
      if (rows.length < 1000) break;
    }
  }
  return refs;
}

async function listBucketFilesRecursive(admin: DynamicDbClient): Promise<
  Array<{ name: string; sizeBytes: number; mimeType: string; createdAt: string | null; updatedAt: string | null }>
> {
  const bucket = admin.storage.from(PARTS_BUCKET);
  const out: Array<{ name: string; sizeBytes: number; mimeType: string; createdAt: string | null; updatedAt: string | null }> = [];
  const queue: string[] = [""];
  const visited = new Set<string>();

  while (queue.length > 0 && out.length < 5000) {
    const prefix = queue.shift() ?? "";
    if (visited.has(prefix)) continue;
    visited.add(prefix);

    for (let offset = 0; ; offset += 100) {
      const { data, error } = await bucket.list(prefix, {
        limit: 100,
        offset,
        sortBy: { column: "name", order: "asc" },
      });
      if (error) throw new Error("تعذر قراءة ملفات سلة الصور");
      const items = data ?? [];
      for (const item of items) {
        if (!item.name || item.name === ".emptyFolderPlaceholder") continue;
        const fullPath = prefix ? `${prefix}/${item.name}` : item.name;
        const meta = item.metadata;
        if (!item.id && !meta) {
          // Folder entry in Supabase Storage list()
          queue.push(fullPath);
        } else {
          const sizeVal = Number(meta?.["size"] ?? 0);
          out.push({
            name: fullPath,
            sizeBytes: Number.isFinite(sizeVal) && sizeVal > 0 ? sizeVal : 0,
            mimeType: typeof meta?.["mimetype"] === "string" ? meta["mimetype"] : "",
            createdAt: item.created_at ?? null,
            updatedAt: item.updated_at ?? null,
          });
        }
      }
      if (items.length < 100) break;
    }
  }
  return out;
}

async function writeAuditLog(
  admin: DynamicDbClient,
  payload: {
    departmentId: string | null;
    actorId: string;
    actorName: string;
    action: string;
    target: string;
    details: Record<string, unknown>;
  },
) {
  try {
    await admin.from("storage_audit_logs").insert({
      department_id: payload.departmentId,
      actor_id: payload.actorId,
      actor_name: payload.actorName,
      action: payload.action,
      target: payload.target,
      details: payload.details,
    });
  } catch {
    /* Audit table might not be migrated yet in older DB instances. */
  }
}

function finalizeOverview(raw: {
  dbSizeBytes: number;
  dbSizeAvailable: boolean;
  bucketTotalBytes: number;
  bucketFileCount: number;
  quotaBytes: number;
  tables: StorageTableStat[];
  files: StorageFileEntry[];
  auditLogs: StorageAuditLogEntry[];
  departmentId: string | null;
}): StorageOverview {
  let orphanCount = 0;
  let orphanBytes = 0;
  for (const f of raw.files) {
    if (f.linkedCount === 0) {
      orphanCount += 1;
      orphanBytes += f.sizeBytes;
    }
  }
  return { ...raw, orphanCount, orphanBytes };
}

export const getStorageOverview = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => overviewSchema.parse(input ?? {}))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }): Promise<StorageOverview> => {
    await requireStorageAdmin(context as unknown as AuthContext);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as unknown as DynamicDbClient;
    const deptId = data.departmentId ?? null;
    const bucket = admin.storage.from(PARTS_BUCKET);

    // Preferred path: single server-side PostgreSQL RPC (pg_database_size + SQL orphan detection).
    const rpcRes = await (context.supabase as unknown as AuthContext["supabase"]).rpc(
      "get_storage_overview",
      { _department_id: deptId },
    );
    if (!rpcRes.error && rpcRes.data && typeof rpcRes.data === "object") {
      const payload = rpcRes.data as Record<string, unknown>;
      const rawFiles = Array.isArray(payload["files"]) ? (payload["files"] as Array<Record<string, unknown>>) : [];
      const files: StorageFileEntry[] = rawFiles.map((f) => {
        const name = String(f["name"] ?? "");
        const sources = Array.isArray(f["linked_sources"])
          ? (f["linked_sources"] as unknown[]).map(String)
          : [];
        return {
          name,
          sizeBytes: Number(f["size_bytes"] ?? 0) || 0,
          mimeType: String(f["mime_type"] ?? ""),
          createdAt: typeof f["created_at"] === "string" ? f["created_at"] : null,
          updatedAt: typeof f["updated_at"] === "string" ? f["updated_at"] : null,
          linkedCount: Number(f["linked_count"] ?? 0) || 0,
          linkedSources: sources,
          url: name ? bucket.getPublicUrl(name).data.publicUrl : "",
        };
      });
      const rawTables = Array.isArray(payload["tables"]) ? (payload["tables"] as Array<Record<string, unknown>>) : [];
      const tables: StorageTableStat[] = rawTables.map((t) => ({
        tableName: String(t["table_name"] ?? ""),
        totalBytes: Number(t["total_bytes"] ?? 0) || 0,
        rowEstimate: Number(t["row_estimate"] ?? 0) || 0,
      }));
      const rawLogs = Array.isArray(payload["audit_logs"]) ? (payload["audit_logs"] as Array<Record<string, unknown>>) : [];
      const auditLogs: StorageAuditLogEntry[] = rawLogs.map((l) => ({
        id: Number(l["id"] ?? 0),
        action: String(l["action"] ?? ""),
        target: typeof l["target"] === "string" ? l["target"] : null,
        actorName: typeof l["actor_name"] === "string" ? l["actor_name"] : null,
        details: (l["details"] && typeof l["details"] === "object"
          ? (l["details"] as Record<string, unknown>)
          : {}),
        createdAt: String(l["created_at"] ?? ""),
      }));
      return finalizeOverview({
        dbSizeBytes: Number(payload["db_size_bytes"] ?? 0) || 0,
        dbSizeAvailable: payload["db_size_available"] === true,
        bucketTotalBytes: Number(payload["bucket_total_bytes"] ?? 0) || 0,
        bucketFileCount: Number(payload["bucket_file_count"] ?? files.length) || 0,
        quotaBytes: Number(payload["quota_bytes"] ?? DEFAULT_QUOTA_BYTES) || DEFAULT_QUOTA_BYTES,
        tables,
        files,
        auditLogs,
        departmentId: deptId,
      });
    }

    // Fallback when migration RPC is not deployed yet: server-side Storage API + link scan.
    const [rawFiles, refs] = await Promise.all([
      listBucketFilesRecursive(admin),
      collectLinkedImageRefs(admin),
    ]);

    let quotaBytes = DEFAULT_QUOTA_BYTES;
    if (deptId) {
      const { data: setting } = await admin
        .from("storage_settings")
        .select("quota_bytes")
        .eq("department_id", deptId)
        .maybeSingle();
      if (setting && Number(setting["quota_bytes"]) > 0) {
        quotaBytes = Number(setting["quota_bytes"]);
      }
    }

    let auditLogs: StorageAuditLogEntry[] = [];
    const logsRes = await admin
      .from("storage_audit_logs")
      .select("id,action,target,actor_name,details,created_at")
      .order("created_at", { ascending: false })
      .limit(30);
    if (!logsRes.error && logsRes.data) {
      auditLogs = logsRes.data.map((l) => ({
        id: Number(l["id"] ?? 0),
        action: String(l["action"] ?? ""),
        target: typeof l["target"] === "string" ? l["target"] : null,
        actorName: typeof l["actor_name"] === "string" ? l["actor_name"] : null,
        details: (l["details"] && typeof l["details"] === "object"
          ? (l["details"] as Record<string, unknown>)
          : {}),
        createdAt: String(l["created_at"] ?? ""),
      }));
    }

    const files: StorageFileEntry[] = rawFiles.map((f) => {
      const ref = refs.get(f.name);
      return {
        ...f,
        linkedCount: ref?.count ?? 0,
        linkedSources: ref ? Array.from(ref.sources).sort() : [],
        url: bucket.getPublicUrl(f.name).data.publicUrl,
      };
    });
    const bucketTotalBytes = files.reduce((sum, f) => sum + f.sizeBytes, 0);

    return finalizeOverview({
      dbSizeBytes: 0,
      dbSizeAvailable: false,
      bucketTotalBytes,
      bucketFileCount: files.length,
      quotaBytes,
      tables: [],
      files,
      auditLogs,
      departmentId: deptId,
    });
  });

export const updateStorageQuota = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => quotaSchema.parse(input))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }) => {
    const actor = await requireStorageAdmin(context as unknown as AuthContext);
    const rpcRes = await (context.supabase as unknown as AuthContext["supabase"]).rpc(
      "set_storage_quota",
      { _department_id: data.departmentId, _quota_bytes: data.quotaBytes },
    );
    if (!rpcRes.error) return { quotaBytes: data.quotaBytes };

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as unknown as DynamicDbClient;
    const { error } = await admin.from("storage_settings").upsert(
      {
        department_id: data.departmentId,
        quota_bytes: data.quotaBytes,
        updated_by: actor.userId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "department_id" },
    );
    if (error) {
      throw new Error("تعذر حفظ حد السعة المرجعي. تأكد من تطبيق ترحيل قاعدة البيانات الخاص بقسم التخزين.");
    }
    await writeAuditLog(admin, {
      departmentId: data.departmentId,
      actorId: actor.userId,
      actorName: actor.actorName,
      action: "quota_updated",
      target: data.departmentId,
      details: { quota_bytes: data.quotaBytes },
    });
    return { quotaBytes: data.quotaBytes };
  });

export const uploadStorageImage = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => uploadSchema.parse(input))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }) => {
    const actor = await requireStorageAdmin(context as unknown as AuthContext);
    const buffer = Buffer.from(data.base64, "base64");
    const err = validateUploadFile({
      name: data.fileName,
      type: data.mimeType,
      size: buffer.length,
    });
    if (err) throw new Error(err);

    const detectedMime = detectImageMimeFromMagicBytes(buffer);
    if (!detectedMime || !ALLOWED_IMAGE_MIMES.has(detectedMime)) {
      throw new Error("محتوى الملف لا يطابق صيغة صورة صالحة وآمنة");
    }

    const objectKey = sanitizeStoragePath("admin-uploads", data.fileName);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as unknown as DynamicDbClient;
    const bucket = admin.storage.from(PARTS_BUCKET);
    const { error } = await bucket.upload(objectKey, buffer, {
      contentType: detectedMime,
      upsert: false,
    });
    if (error) throw new Error(`تعذر رفع الصورة: ${error.message}`);

    await writeAuditLog(admin, {
      departmentId: data.departmentId ?? null,
      actorId: actor.userId,
      actorName: actor.actorName,
      action: "file_uploaded",
      target: objectKey,
      details: { size_bytes: buffer.length, mime_type: detectedMime },
    });

    return {
      name: objectKey,
      sizeBytes: buffer.length,
      mimeType: detectedMime,
      url: bucket.getPublicUrl(objectKey).data.publicUrl,
    };
  });

export const deleteStorageFiles = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => deleteSchema.parse(input))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }) => {
    const actor = await requireStorageAdmin(context as unknown as AuthContext);
    const uniqueNames = Array.from(new Set(data.names));
    for (const name of uniqueNames) {
      if (!isValidStorageObjectPath(name)) {
        throw new Error(`مسار ملف غير صالح: ${name}`);
      }
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as unknown as DynamicDbClient;

    // Re-verify live references right before deletion to prevent accidental removal of active images.
    const refs = await collectLinkedImageRefs(admin);
    const linked = uniqueNames.filter((name) => (refs.get(name)?.count ?? 0) > 0);
    if (linked.length > 0 && !data.confirmLinked) {
      throw new Error(
        `لا يمكن حذف ${linked.length} ملف مرتبط بمادة أو إندنت دون تأكيد الحذف القسري.`,
      );
    }

    const { error } = await admin.storage.from(PARTS_BUCKET).remove(uniqueNames);
    if (error) throw new Error(`تعذر حذف الملفات: ${error.message}`);

    const action =
      data.mode === "orphans"
        ? "orphans_deleted"
        : linked.length > 0
        ? "file_force_deleted"
        : "file_deleted";

    await writeAuditLog(admin, {
      departmentId: data.departmentId ?? null,
      actorId: actor.userId,
      actorName: actor.actorName,
      action,
      target: uniqueNames.length === 1 ? uniqueNames[0] : `${uniqueNames.length} ملفات`,
      details: { count: uniqueNames.length, linked_count: linked.length, names: uniqueNames.slice(0, 20) },
    });

    return { deletedCount: uniqueNames.length, forcedLinkedCount: linked.length };
  });
