import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Database,
  HardDrive,
  History,
  Image as ImageIcon,
  ImageOff,
  Link2,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  WifiOff,
} from "lucide-react";
import { toast } from "sonner";
import { AppHeader } from "@/components/parts/AppHeader";
import { PermissionGate } from "@/components/parts/NoAccess";
import {
  PartImageLightbox,
  type PartImageLightboxState,
} from "@/components/parts/PartImageGallery";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuth } from "@/lib/auth-context";
import {
  clearAllCacheStorage,
  clearCacheByName,
  inspectLocalStorage,
  rebuildDepartmentLocalData,
  type LocalStorageSnapshot,
} from "@/lib/local-storage-inspector";
import {
  deleteStorageFiles,
  getStorageOverview,
  updateStorageQuota,
  uploadStorageImage,
} from "@/lib/storage.functions";
import {
  AUDIT_ACTION_LABELS,
  computeStorageMetrics,
  filterAndSortStorageFiles,
  formatBytes,
  MAX_UPLOAD_BYTES,
  validateUploadFile,
  type StorageFileEntry,
  type StorageFileFilter,
  type StorageOverview,
} from "@/lib/storage-utils";

export const Route = createFileRoute("/_authenticated/storage")({
  head: () => ({
    meta: [{ title: "قسم التخزين — الإدارة" }],
  }),
  component: () => (
    <PermissionGate permission="storage_manage">
      <StoragePage />
    </PermissionGate>
  ),
});

type QuotaUnit = "MB" | "GB";

type DeleteModalState = {
  open: boolean;
  mode: "selected" | "orphans";
  files: StorageFileEntry[];
};

const SOURCE_LABELS: Record<string, string> = {
  materials: "المواد",
  indents: "الإندنتات",
};

function bytesToEditor(bytes: number): { value: string; unit: QuotaUnit } {
  const gb = 1024 * 1024 * 1024;
  const mb = 1024 * 1024;
  if (bytes >= gb && bytes % (gb / 10) === 0) {
    return { value: String(Number((bytes / gb).toFixed(2))), unit: "GB" };
  }
  if (bytes >= gb) {
    return { value: String(Number((bytes / gb).toFixed(2))), unit: "GB" };
  }
  return { value: String(Math.max(1, Math.round(bytes / mb))), unit: "MB" };
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function formatArabicDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  try {
    return new Intl.DateTimeFormat("ar-SA", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(d);
  } catch {
    return d.toLocaleString();
  }
}

function FileThumbnail({
  file,
  onOpen,
}: {
  file: StorageFileEntry;
  onOpen: (file: StorageFileEntry) => void;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <button
      type="button"
      onClick={() => onOpen(file)}
      title="معاينة الصورة"
      aria-label={`معاينة صورة ${file.name}`}
      className="group relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted/40 transition hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {failed || !file.url ? (
        <ImageOff className="h-4 w-4 text-muted-foreground" />
      ) : (
        <img
          src={file.url}
          alt={file.name}
          loading="lazy"
          onError={() => setFailed(true)}
          className="h-full w-full object-contain p-0.5 transition-transform duration-150 group-hover:scale-105"
        />
      )}
    </button>
  );
}

function StoragePage() {
  const { user, department, departments, can } = useAuth();
  const activeDeptId = department?.id ?? departments[0]?.id ?? null;

  const getOverviewFn = useServerFn(getStorageOverview);
  const updateQuotaFn = useServerFn(updateStorageQuota);
  const uploadImageFn = useServerFn(uploadStorageImage);
  const deleteFilesFn = useServerFn(deleteStorageFiles);

  const [overview, setOverview] = useState<StorageOverview | null>(null);
  const [loadingCloud, setLoadingCloud] = useState(true);
  const [cloudError, setCloudError] = useState<string | null>(null);

  const [localSnap, setLocalSnap] = useState<LocalStorageSnapshot | null>(null);
  const [loadingLocal, setLoadingLocal] = useState(true);
  const [localBusy, setLocalBusy] = useState<string | null>(null);

  const [quotaInput, setQuotaInput] = useState("1");
  const [quotaUnit, setQuotaUnit] = useState<QuotaUnit>("GB");
  const [savingQuota, setSavingQuota] = useState(false);

  const [showTables, setShowTables] = useState(false);
  const [showIdbTables, setShowIdbTables] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [fileFilter, setFileFilter] = useState<StorageFileFilter>("all");
  const [selectedNames, setSelectedNames] = useState<Set<string>>(new Set());

  const [uploading, setUploading] = useState(false);
  const uploadInputRef = useRef<HTMLInputElement>(null);

  const [deleteModal, setDeleteModal] = useState<DeleteModalState>({
    open: false,
    mode: "selected",
    files: [],
  });
  const [confirmForceLinked, setConfirmForceLinked] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [clearAllCachesOpen, setClearAllCachesOpen] = useState(false);
  const [lightbox, setLightbox] = useState<PartImageLightboxState | null>(null);

  const loadCloud = useCallback(async () => {
    setLoadingCloud(true);
    setCloudError(null);
    try {
      const data = await getOverviewFn({ data: { departmentId: activeDeptId } });
      setOverview(data);
      const editor = bytesToEditor(data.quotaBytes);
      setQuotaInput(editor.value);
      setQuotaUnit(editor.unit);
      setSelectedNames((prev) => {
        const existing = new Set(data.files.map((f) => f.name));
        const next = new Set<string>();
        prev.forEach((n) => {
          if (existing.has(n)) next.add(n);
        });
        return next;
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "تعذر تحميل بيانات التخزين السحابي";
      setCloudError(msg);
      toast.error(msg);
    } finally {
      setLoadingCloud(false);
    }
  }, [activeDeptId, getOverviewFn]);

  const loadLocal = useCallback(async () => {
    setLoadingLocal(true);
    try {
      const snap = await inspectLocalStorage();
      setLocalSnap(snap);
    } catch {
      toast.error("تعذر فحص التخزين المحلي في المتصفح");
    } finally {
      setLoadingLocal(false);
    }
  }, []);

  const refreshAll = useCallback(async () => {
    await Promise.all([loadCloud(), loadLocal()]);
  }, [loadCloud, loadLocal]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const combinedUsedBytes = useMemo(() => {
    if (!overview) return 0;
    return overview.dbSizeBytes + overview.bucketTotalBytes;
  }, [overview]);

  const cloudMetrics = useMemo(
    () => computeStorageMetrics(combinedUsedBytes, overview?.quotaBytes ?? 1024 * 1024 * 1024),
    [combinedUsedBytes, overview?.quotaBytes],
  );

  const localMetrics = useMemo(
    () =>
      localSnap && localSnap.supported && localSnap.quotaBytes > 0
        ? computeStorageMetrics(localSnap.usageBytes, localSnap.quotaBytes)
        : null,
    [localSnap],
  );

  const filteredFiles = useMemo(() => {
    if (!overview) return [];
    return filterAndSortStorageFiles(overview.files, searchQuery, fileFilter);
  }, [overview, searchQuery, fileFilter]);

  const orphanFiles = useMemo(
    () => (overview ? overview.files.filter((f) => f.linkedCount === 0) : []),
    [overview],
  );

  const selectedFiles = useMemo(() => {
    if (!overview) return [];
    return overview.files.filter((f) => selectedNames.has(f.name));
  }, [overview, selectedNames]);

  const allVisibleSelected =
    filteredFiles.length > 0 && filteredFiles.every((f) => selectedNames.has(f.name));

  const toggleSelectAllVisible = () => {
    setSelectedNames((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        filteredFiles.forEach((f) => next.delete(f.name));
      } else {
        filteredFiles.forEach((f) => next.add(f.name));
      }
      return next;
    });
  };

  const toggleSelectOne = (name: string) => {
    setSelectedNames((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const handleSaveQuota = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDeptId) {
      toast.error("لا يوجد قسم نشط لحفظ حد السعة المرجعي");
      return;
    }
    const numeric = Number(quotaInput);
    if (!Number.isFinite(numeric) || numeric <= 0) {
      toast.error("أدخل قيمة رقمية موجبة لحد السعة المرجعي");
      return;
    }
    const multiplier = quotaUnit === "GB" ? 1024 * 1024 * 1024 : 1024 * 1024;
    const quotaBytes = Math.round(numeric * multiplier);
    setSavingQuota(true);
    try {
      await updateQuotaFn({ data: { departmentId: activeDeptId, quotaBytes } });
      toast.success("تم تحديث حد السعة المرجعي بنجاح");
      await loadCloud();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر تحديث حد السعة");
    } finally {
      setSavingQuota(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const validationError = validateUploadFile({
      name: file.name,
      type: file.type,
      size: file.size,
    });
    if (validationError) {
      toast.error(validationError);
      return;
    }

    setUploading(true);
    try {
      const buffer = await file.arrayBuffer();
      const base64 = arrayBufferToBase64(buffer);
      await uploadImageFn({
        data: {
          departmentId: activeDeptId,
          fileName: file.name,
          mimeType: file.type || "image/jpeg",
          base64,
        },
      });
      toast.success("تم رفع الصورة إلى سلة parts-images بنجاح");
      await loadCloud();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر رفع الصورة");
    } finally {
      setUploading(false);
    }
  };

  const openDeleteModal = (files: StorageFileEntry[], mode: "selected" | "orphans") => {
    if (files.length === 0) return;
    setConfirmForceLinked(false);
    setDeleteModal({ open: true, mode, files });
  };

  const modalLinkedFiles = useMemo(
    () => deleteModal.files.filter((f) => f.linkedCount > 0),
    [deleteModal.files],
  );
  const modalTotalBytes = useMemo(
    () => deleteModal.files.reduce((sum, f) => sum + f.sizeBytes, 0),
    [deleteModal.files],
  );

  const handleConfirmDelete = async () => {
    if (deleteModal.files.length === 0) return;
    if (modalLinkedFiles.length > 0 && !confirmForceLinked) {
      toast.error("يرجى تأكيد الموافقة الصريحة قبل حذف ملفات مرتبطة بسجلات");
      return;
    }
    setDeleting(true);
    try {
      const res = await deleteFilesFn({
        data: {
          departmentId: activeDeptId,
          names: deleteModal.files.map((f) => f.name),
          confirmLinked: modalLinkedFiles.length > 0 ? confirmForceLinked : false,
          mode: deleteModal.mode,
        },
      });
      toast.success(`تم حذف ${res.deletedCount} ملف بنجاح`);
      setDeleteModal({ open: false, mode: "selected", files: [] });
      setConfirmForceLinked(false);
      setSelectedNames((prev) => {
        const next = new Set(prev);
        deleteModal.files.forEach((f) => next.delete(f.name));
        return next;
      });
      await loadCloud();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر حذف الملفات");
    } finally {
      setDeleting(false);
    }
  };

  const handleClearSingleCache = async (cacheName: string) => {
    setLocalBusy(cacheName);
    try {
      const ok = await clearCacheByName(cacheName);
      if (ok) toast.success(`تم تفريغ كاش ${cacheName} مع الحفاظ التام على offline-queue`);
      else toast.info(`لم يتم العثور على كاش ${cacheName}`);
      await loadLocal();
    } catch {
      toast.error(`تعذر تفريغ كاش ${cacheName}`);
    } finally {
      setLocalBusy(null);
    }
  };

  const handleClearAllCaches = async () => {
    setLocalBusy("__all_caches__");
    try {
      const count = await clearAllCacheStorage();
      toast.success(`تم تفريغ ${count} مخزن كاش مع بقاء العمليات المعلّقة آمنة`);
      setClearAllCachesOpen(false);
      await loadLocal();
    } catch {
      toast.error("تعذر تفريغ Cache Storage");
    } finally {
      setLocalBusy(null);
    }
  };

  const handleRebuildLocalData = async () => {
    if (!user?.id || !activeDeptId) {
      toast.error("لا يوجد مستخدم أو قسم نشط");
      return;
    }
    if ((localSnap?.pendingQueueCount ?? 0) > 0) {
      toast.error("أكمل مزامنة العمليات المعلّقة في offline-queue قبل إعادة البناء");
      return;
    }
    setLocalBusy("__rebuild__");
    try {
      const res = await rebuildDepartmentLocalData({
        can,
        userId: user.id,
        departmentId: activeDeptId,
      });
      toast.success(
        `تمت إعادة بناء ${res.tablesUpdated} جدول محلي (${res.rowsSaved.toLocaleString("en-US")} سجل)`,
      );
      await loadLocal();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذرت إعادة بناء البيانات المحلية");
    } finally {
      setLocalBusy(null);
    }
  };

  const openFilePreview = (file: StorageFileEntry) => {
    const viewList = filteredFiles.length > 0 ? filteredFiles : [file];
    const idx = Math.max(
      0,
      viewList.findIndex((f) => f.name === file.name),
    );
    const sourcesLabel =
      file.linkedCount > 0
        ? `مرتبط (${file.linkedSources.map((s) => SOURCE_LABELS[s] ?? s).join("، ")})`
        : "ملف يتيم غير مرتبط";
    setLightbox({
      images: viewList.map((f) => f.url),
      index: idx,
      title: file.name,
      subtitle: `${formatBytes(file.sizeBytes)} · ${sourcesLabel}`,
    });
  };

  const barColorClass =
    cloudMetrics.level === "critical"
      ? "bg-destructive"
      : cloudMetrics.level === "warning"
      ? "bg-warning"
      : "bg-primary";

  const materialCache = localSnap?.caches.find((c) => c.name === "material-images");
  const staticCache = localSnap?.caches.find((c) => c.name === "static-assets");
  const pendingCount = localSnap?.pendingQueueCount ?? 0;

  return (
    <div className="min-h-screen bg-background text-foreground" dir="rtl">
      <AppHeader
        title="قسم التخزين"
        subtitle="مراقبة المساحة السحابية، إدارة صور parts-images، والتحكم الآمن في التخزين المحلي"
        actions={[
          {
            label: "تحديث الكل",
            icon: RefreshCw,
            onClick: () => void refreshAll(),
          },
        ]}
      />

      <main className="mx-auto max-w-[1600px] space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        {/* Cloud Storage KPIs */}
        <section className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10 text-primary">
                <Database className="h-5 w-5" />
              </span>
              <div>
                <h2 className="text-base font-bold text-foreground">
                  التخزين السحابي (Supabase)
                </h2>
                <p className="text-xs text-muted-foreground">
                  {department?.name ? `القسم النشط: ${department.name}` : "عرض المساحة السحابية للمشروع"}
                </p>
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void loadCloud()}
              disabled={loadingCloud}
              className="gap-1.5"
            >
              {loadingCloud ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4" />
              )}
              <span>تحديث السحابة</span>
            </Button>
          </div>

          {cloudError && (
            <div className="flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{cloudError}</span>
            </div>
          )}

          {overview && !overview.dbSizeAvailable && (
            <div className="flex items-start gap-2.5 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-xs text-foreground">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <p>
                يتم حالياً عرض أحجام ملفات سلة <span className="font-mono" dir="ltr">parts-images</span> وكشف الملفات اليتيمة من الخادم مباشرة. لتفعيل قراءة الحجم الفعلي لقاعدة البيانات (<span className="font-mono" dir="ltr">pg_database_size</span>) وتفصيل الجداول وحفظ سجل التدقيق، طبّق ملف الترحيل{" "}
                <span className="font-mono font-semibold" dir="ltr">
                  supabase/migrations/20261220200600_storage_management.sql
                </span>
                .
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-xl border border-border bg-background p-4">
              <p className="text-xs font-medium text-muted-foreground">
                مساحة قاعدة البيانات (PostgreSQL)
              </p>
              <p className="mt-2 font-mono text-2xl font-bold text-foreground" dir="ltr">
                {loadingCloud && !overview
                  ? "..."
                  : overview?.dbSizeAvailable
                  ? formatBytes(overview.dbSizeBytes)
                  : "يتطلب الترحيل"}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {overview?.dbSizeAvailable
                  ? `${overview.tables.length} جدول مُقاس عبر pg_database_size`
                  : "بانتظار تفعيل دالة SQL"}
              </p>
            </div>

            <div className="rounded-xl border border-border bg-background p-4">
              <p className="text-xs font-medium text-muted-foreground">
                سلة الصور (<span className="font-mono" dir="ltr">parts-images</span>)
              </p>
              <p className="mt-2 font-mono text-2xl font-bold text-foreground" dir="ltr">
                {loadingCloud && !overview ? "..." : formatBytes(overview?.bucketTotalBytes ?? 0)}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {(overview?.bucketFileCount ?? 0).toLocaleString("en-US")} ملف مخزّن
              </p>
            </div>

            <div className="rounded-xl border border-border bg-background p-4">
              <p className="text-xs font-medium text-muted-foreground">
                الملفات اليتيمة (غير المرتبطة)
              </p>
              <p className="mt-2 font-mono text-2xl font-bold text-foreground" dir="ltr">
                {loadingCloud && !overview ? "..." : (overview?.orphanCount ?? 0).toLocaleString("en-US")}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                مساحة قابلة للاسترداد:{" "}
                <span className="font-mono font-semibold" dir="ltr">
                  {formatBytes(overview?.orphanBytes ?? 0)}
                </span>
              </p>
            </div>

            <div className="rounded-xl border border-border bg-background p-4">
              <p className="text-xs font-medium text-muted-foreground">
                المتبقي من الحد المرجعي
              </p>
              <p className="mt-2 font-mono text-2xl font-bold text-foreground" dir="ltr">
                {loadingCloud && !overview ? "..." : formatBytes(cloudMetrics.remainingBytes)}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                المستخدم:{" "}
                <span className="font-mono font-semibold" dir="ltr">
                  {formatBytes(cloudMetrics.usedBytes)}
                </span>{" "}
                /{" "}
                <span className="font-mono" dir="ltr">
                  {formatBytes(cloudMetrics.quotaBytes)}
                </span>
              </p>
            </div>
          </div>

          {/* Occupancy bar + threshold alert */}
          <div className="space-y-3 rounded-xl border border-border bg-muted/25 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="font-semibold text-foreground">
                نسبة الإشغال السحابي المرجعي
              </span>
              <span
                className={`font-mono font-bold ${
                  cloudMetrics.level === "critical"
                    ? "text-destructive"
                    : cloudMetrics.level === "warning"
                    ? "text-warning"
                    : "text-foreground"
                }`}
                dir="ltr"
              >
                {cloudMetrics.percent}%
              </span>
            </div>
            <div className="h-3 w-full overflow-hidden rounded-full bg-muted">
              <div
                className={`h-full rounded-full transition-all duration-300 ${barColorClass}`}
                style={{ width: `${Math.min(100, Math.max(0, cloudMetrics.percent))}%` }}
              />
            </div>

            {cloudMetrics.level === "critical" && (
              <div className="flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs font-semibold text-destructive">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>
                  تحذير حرج: تجاوز الاستخدام السحابي 90% من الحد المرجعي. يُنصح بحذف الملفات اليتيمة أو ترقية الخطة فوراً.
                </span>
              </div>
            )}
            {cloudMetrics.level === "warning" && (
              <div className="flex items-center gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs font-semibold text-foreground">
                <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />
                <span>
                  تنبيه: تجاوز الاستخدام السحابي 80% من الحد المرجعي. راجع الملفات الأكبر حجماً واليتيمة.
                </span>
              </div>
            )}

            {/* Admin reference quota setting */}
            <form
              onSubmit={handleSaveQuota}
              className="flex flex-wrap items-end gap-3 border-t border-border pt-3"
            >
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="storage-quota-input"
                  className="text-xs font-medium text-muted-foreground"
                >
                  حد السعة المرجعي (يُحفظ في إعدادات النظام)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="storage-quota-input"
                    type="number"
                    min="1"
                    step="0.1"
                    value={quotaInput}
                    onChange={(e) => setQuotaInput(e.target.value)}
                    dir="ltr"
                    className="h-9 w-28 rounded-lg border border-input bg-background px-3 font-mono text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                  <select
                    aria-label="وحدة القياس"
                    value={quotaUnit}
                    onChange={(e) => setQuotaUnit(e.target.value as QuotaUnit)}
                    className="h-9 rounded-lg border border-input bg-background px-2.5 text-sm font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                  >
                    <option value="MB">MB</option>
                    <option value="GB">GB</option>
                  </select>
                </div>
              </div>
              <Button
                type="submit"
                size="sm"
                disabled={savingQuota || !activeDeptId}
                className="h-9 gap-1.5"
              >
                {savingQuota && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>حفظ الحد المرجعي</span>
              </Button>
            </form>
          </div>

          {/* Collapsible SQL table breakdown */}
          {overview && overview.tables.length > 0 && (
            <div className="rounded-xl border border-border bg-background">
              <button
                type="button"
                onClick={() => setShowTables((v) => !v)}
                className="flex w-full items-center justify-between px-4 py-3 text-sm font-semibold text-foreground hover:bg-muted/40"
              >
                <span>تفصيل أحجام جداول قاعدة البيانات ({overview.tables.length})</span>
                {showTables ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </button>
              {showTables && (
                <div className="overflow-x-auto border-t border-border">
                  <table className="w-full text-right text-xs">
                    <thead className="bg-muted/40 text-muted-foreground">
                      <tr>
                        <th className="px-4 py-2 font-semibold">اسم الجدول</th>
                        <th className="px-4 py-2 font-semibold">تقدير الصفوف</th>
                        <th className="px-4 py-2 font-semibold">الحجم الإجمالي</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {overview.tables.map((t) => (
                        <tr key={t.tableName} className="hover:bg-muted/20">
                          <td className="px-4 py-2 font-mono font-medium" dir="ltr">
                            {t.tableName}
                          </td>
                          <td className="px-4 py-2 font-mono" dir="ltr">
                            {Math.max(0, t.rowEstimate).toLocaleString("en-US")}
                          </td>
                          <td className="px-4 py-2 font-mono font-semibold" dir="ltr">
                            {formatBytes(t.totalBytes)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Local Browser Storage & Safe Offline Controls */}
        <section className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10 text-primary">
                <HardDrive className="h-5 w-5" />
              </span>
              <div>
                <h2 className="text-base font-bold text-foreground">
                  التخزين المحلي في المتصفح (العمل بدون إنترنت)
                </h2>
                <p className="text-xs text-muted-foreground">
                  فحص حصة المتصفح، Cache Storage، وقاعدة spare-parts-offline في IndexedDB
                </p>
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void loadLocal()}
              disabled={loadingLocal}
              className="gap-1.5"
            >
              {loadingLocal ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4" />
              )}
              <span>فحص التخزين المحلي</span>
            </Button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-xl border border-border bg-background p-4">
              <p className="text-xs font-medium text-muted-foreground">المتاح في المتصفح (quota)</p>
              <p className="mt-2 font-mono text-2xl font-bold text-foreground" dir="ltr">
                {localSnap?.supported ? formatBytes(localSnap.quotaBytes) : "غير مدعوم"}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {localMetrics ? `نسبة الاستخدام: ${localMetrics.percent}%` : "عبر navigator.storage.estimate()"}
              </p>
            </div>

            <div className="rounded-xl border border-border bg-background p-4">
              <p className="text-xs font-medium text-muted-foreground">المستخدم محلياً (usage)</p>
              <p className="mt-2 font-mono text-2xl font-bold text-foreground" dir="ltr">
                {localSnap?.supported ? formatBytes(localSnap.usageBytes) : "—"}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                المتبقي:{" "}
                <span className="font-mono font-semibold" dir="ltr">
                  {localSnap?.supported ? formatBytes(localSnap.remainingBytes) : "—"}
                </span>
              </p>
            </div>

            <div className="rounded-xl border border-border bg-background p-4">
              <p className="text-xs font-medium text-muted-foreground">
                قاعدة IndexedDB (<span className="font-mono" dir="ltr">spare-parts-offline</span>)
              </p>
              <p className="mt-2 font-mono text-2xl font-bold text-foreground" dir="ltr">
                {localSnap ? formatBytes(localSnap.indexedDbBytes) : "..."}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {(localSnap?.indexedDbEntries ?? 0).toLocaleString("en-US")} مفتاح بيانات
              </p>
            </div>

            <div className="rounded-xl border border-border bg-background p-4">
              <p className="text-xs font-medium text-muted-foreground">
                حجم <span className="font-mono" dir="ltr">localStorage</span>
              </p>
              <p className="mt-2 font-mono text-2xl font-bold text-foreground" dir="ltr">
                {localSnap ? formatBytes(localSnap.localStorageBytes) : "..."}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                تفضيلات الواجهة وإعدادات الجلسة
              </p>
            </div>
          </div>

          {/* Protected offline-queue notice */}
          <div
            className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
              pendingCount > 0
                ? "border-warning/50 bg-warning/10 text-foreground"
                : "border-success/40 bg-success/10 text-foreground"
            }`}
          >
            <div className="flex items-start gap-2.5">
              <ShieldCheck
                className={`mt-0.5 h-5 w-5 shrink-0 ${
                  pendingCount > 0 ? "text-warning" : "text-success"
                }`}
              />
              <div>
                <p className="font-semibold">
                  حماية العمليات المعلّقة (<span className="font-mono" dir="ltr">offline-queue</span>)
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {pendingCount > 0
                    ? `يوجد ${pendingCount} عملية غير مزامنة في offline-queue. أزرار تفريغ الكاش معزولة تماماً ولا تمس هذه العمليات، وإعادة بناء البيانات المحلية متوقفة مؤقتاً حتى تكتمل المزامنة.`
                    : "لا توجد عمليات معلّقة حالياً. تنظيف Cache Storage معزول بالكامل عن قائمة offline-queue ولا يحذف أي بيانات غير مزامنة."}
                </p>
              </div>
            </div>
            <span
              className="rounded-lg border border-border bg-background px-2.5 py-1 font-mono text-xs font-bold"
              dir="ltr"
            >
              {pendingCount} pending
            </span>
          </div>

          {/* Cache Storage list & Safe Controls */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="space-y-2 rounded-xl border border-border bg-background p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-foreground">مخازن Cache Storage</h3>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={
                    localBusy !== null || !localSnap || localSnap.caches.length === 0
                  }
                  onClick={() => setClearAllCachesOpen(true)}
                  className="gap-1.5 text-destructive hover:bg-destructive/10 hover:text-destructive"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>تفريغ كل الكاش</span>
                </Button>
              </div>

              {!localSnap || localSnap.caches.length === 0 ? (
                <p className="py-4 text-center text-xs text-muted-foreground">
                  لا توجد مخازن كاش حالياً في هذا المتصفح.
                </p>
              ) : (
                <div className="divide-y divide-border rounded-lg border border-border">
                  {localSnap.caches.map((cache) => (
                    <div
                      key={cache.name}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-mono font-semibold text-foreground" dir="ltr">
                          {cache.name}
                        </p>
                        <p className="text-muted-foreground">
                          {cache.entries.toLocaleString("en-US")} عنصر ·{" "}
                          <span className="font-mono" dir="ltr">
                            {formatBytes(cache.bytes)}
                          </span>
                        </p>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={localBusy !== null}
                        onClick={() => void handleClearSingleCache(cache.name)}
                        className="h-8 gap-1 text-destructive hover:bg-destructive/10 hover:text-destructive"
                      >
                        {localBusy === cache.name ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                        <span>تفريغ</span>
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-col justify-between gap-4 rounded-xl border border-border bg-background p-4">
              <div className="space-y-2">
                <h3 className="text-sm font-bold text-foreground">
                  إجراءات سريعة وآمنة للتخزين المحلي
                </h3>
                <p className="text-xs text-muted-foreground">
                  يمكنك تفريغ كاش الصور أو الملفات الثابتة لإخلاء المساحة، أو إعادة بناء نسخة البيانات المحلية للقسم النشط من السحابة دون المساس بـ{" "}
                  <span className="font-mono" dir="ltr">offline-queue</span>.
                </p>
                <div className="flex flex-wrap gap-2 pt-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={localBusy !== null || !materialCache}
                    onClick={() => void handleClearSingleCache("material-images")}
                    className="gap-1.5"
                  >
                    {localBusy === "material-images" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Trash2 className="h-4 w-4" />
                    )}
                    <span>
                      تفريغ material-images
                      {materialCache ? ` (${formatBytes(materialCache.bytes)})` : ""}
                    </span>
                  </Button>

                  <Button
                    variant="outline"
                    size="sm"
                    disabled={localBusy !== null || !staticCache}
                    onClick={() => void handleClearSingleCache("static-assets")}
                    className="gap-1.5"
                  >
                    {localBusy === "static-assets" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Trash2 className="h-4 w-4" />
                    )}
                    <span>
                      تفريغ static-assets
                      {staticCache ? ` (${formatBytes(staticCache.bytes)})` : ""}
                    </span>
                  </Button>

                  <Button
                    size="sm"
                    disabled={localBusy !== null || pendingCount > 0 || !activeDeptId}
                    onClick={() => void handleRebuildLocalData()}
                    className="gap-1.5"
                  >
                    {localBusy === "__rebuild__" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <RefreshCw className="h-4 w-4" />
                    )}
                    <span>إعادة بناء بيانات القسم المحلية</span>
                  </Button>
                </div>
                {typeof navigator !== "undefined" && !navigator.onLine && (
                  <p className="flex items-center gap-1.5 text-xs text-warning">
                    <WifiOff className="h-3.5 w-3.5" />
                    <span>الجهاز غير متصل حالياً — اتصل بالإنترنت لإعادة بناء البيانات المحلية.</span>
                  </p>
                )}
              </div>

              {localSnap && localSnap.indexedDbTables.length > 0 && (
                <div className="rounded-lg border border-border">
                  <button
                    type="button"
                    onClick={() => setShowIdbTables((v) => !v)}
                    className="flex w-full items-center justify-between px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted/40"
                  >
                    <span>
                      تفصيل مفاتيح IndexedDB ({localSnap.indexedDbTables.length})
                    </span>
                    {showIdbTables ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                  {showIdbTables && (
                    <div className="max-h-48 overflow-y-auto border-t border-border divide-y divide-border text-xs">
                      {localSnap.indexedDbTables.map((t) => (
                        <div key={t.name} className="flex items-center justify-between gap-2 px-3 py-1.5">
                          <span className="truncate font-mono text-muted-foreground" dir="ltr">
                            {t.name}
                          </span>
                          <span className="shrink-0 font-mono font-medium" dir="ltr">
                            {t.entries} · {formatBytes(t.bytes)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Cloud File Explorer (parts-images) */}
        <section className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10 text-primary">
                <ImageIcon className="h-5 w-5" />
              </span>
              <div>
                <h2 className="text-base font-bold text-foreground">
                  مستعرض ملفات السحابة (<span className="font-mono" dir="ltr">parts-images</span>)
                </h2>
                <p className="text-xs text-muted-foreground">
                  عرض الصور مع حالة ارتباطها بالمواد والإندنتات، رفع صور جديدة، وحذف آمن
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={uploadInputRef}
                type="file"
                accept=".jpg,.jpeg,.png,.webp,.gif,.avif"
                onChange={(e) => void handleFileUpload(e)}
                className="sr-only"
              />
              <Button
                size="sm"
                onClick={() => uploadInputRef.current?.click()}
                disabled={uploading}
                className="gap-1.5"
              >
                {uploading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="h-4 w-4" />
                )}
                <span>إضافة / رفع صورة</span>
              </Button>

              <Button
                variant="destructive"
                size="sm"
                disabled={orphanFiles.length === 0 || deleting}
                onClick={() => openDeleteModal(orphanFiles, "orphans")}
                className="gap-1.5"
              >
                <Trash2 className="h-4 w-4" />
                <span>حذف الملفات اليتيمة ({orphanFiles.length})</span>
              </Button>
            </div>
          </div>

          <p className="text-[11px] text-muted-foreground">
            الصيغ المسموح بها: JPG, PNG, WebP, GIF, AVIF · الحد الأقصى لكل صورة:{" "}
            <span className="font-mono" dir="ltr">
              {formatBytes(MAX_UPLOAD_BYTES)}
            </span>
          </p>

          {/* Search & Filters */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
              <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث باسم الملف أو الصيغة..."
                className="h-9 w-full rounded-lg border border-input bg-background pr-9 pl-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { key: "all", label: `الكل (${overview?.files.length ?? 0})` },
                  { key: "orphans", label: `الملفات اليتيمة فقط (${orphanFiles.length})` },
                  { key: "largest", label: "الأكبر حجماً" },
                ] as const
              ).map((tab) => (
                <Button
                  key={tab.key}
                  variant={fileFilter === tab.key ? "default" : "outline"}
                  size="sm"
                  onClick={() => setFileFilter(tab.key)}
                  className="h-8 text-xs"
                >
                  {tab.label}
                </Button>
              ))}
            </div>
          </div>

          {/* Selection Bar */}
          {selectedFiles.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary/5 px-4 py-2.5 text-sm">
              <span className="font-medium text-foreground">
                تم تحديد {selectedFiles.length} ملف (
                <span className="font-mono" dir="ltr">
                  {formatBytes(selectedFiles.reduce((s, f) => s + f.sizeBytes, 0))}
                </span>
                )
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setSelectedNames(new Set())}
                >
                  إلغاء التحديد
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => openDeleteModal(selectedFiles, "selected")}
                  className="gap-1.5"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>حذف المحدد ({selectedFiles.length})</span>
                </Button>
              </div>
            </div>
          )}

          {/* Files Table */}
          <div className="overflow-x-auto rounded-xl border border-border bg-background">
            {loadingCloud && !overview ? (
              <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
                <Loader2 className="h-5 w-5 animate-spin text-primary" />
                <span>جاري تحميل قائمة الملفات...</span>
              </div>
            ) : filteredFiles.length === 0 ? (
              <div className="py-12 text-center text-sm text-muted-foreground">
                لا توجد ملفات مطابقة للبحث أو الفلتر الحالي.
              </div>
            ) : (
              <table className="w-full min-w-[720px] text-right text-sm">
                <thead className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                  <tr>
                    <th className="w-10 px-3 py-3">
                      <button
                        type="button"
                        onClick={toggleSelectAllVisible}
                        aria-label={allVisibleSelected ? "إلغاء تحديد الكل" : "تحديد الكل"}
                        className="inline-flex h-5 w-5 items-center justify-center rounded border border-border bg-background text-primary"
                      >
                        {allVisibleSelected && <CheckSquare className="h-4 w-4" />}
                      </button>
                    </th>
                    <th className="w-16 px-3 py-3 font-semibold">معاينة</th>
                    <th className="px-3 py-3 font-semibold">اسم الملف</th>
                    <th className="px-3 py-3 font-semibold">الحجم</th>
                    <th className="px-3 py-3 font-semibold">تاريخ الرفع</th>
                    <th className="px-3 py-3 font-semibold">حالة الارتباط</th>
                    <th className="w-20 px-3 py-3 font-semibold text-center">إجراء</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredFiles.map((file) => {
                    const checked = selectedNames.has(file.name);
                    const isLinked = file.linkedCount > 0;
                    return (
                      <tr
                        key={file.name}
                        className={`transition-colors hover:bg-muted/25 ${
                          checked ? "bg-primary/5" : ""
                        }`}
                      >
                        <td className="px-3 py-2.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSelectOne(file.name)}
                            aria-label={`تحديد ${file.name}`}
                            className="h-4 w-4 rounded border-border accent-primary"
                          />
                        </td>
                        <td className="px-3 py-2.5">
                          <FileThumbnail file={file} onOpen={openFilePreview} />
                        </td>
                        <td className="max-w-[280px] px-3 py-2.5">
                          <button
                            type="button"
                            onClick={() => openFilePreview(file)}
                            className="block max-w-full truncate text-left font-mono text-xs font-medium text-foreground hover:text-primary hover:underline"
                            dir="ltr"
                            title={file.name}
                          >
                            {file.name}
                          </button>
                          {file.mimeType && (
                            <p className="font-mono text-[10px] text-muted-foreground" dir="ltr">
                              {file.mimeType}
                            </p>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs font-semibold" dir="ltr">
                          {formatBytes(file.sizeBytes)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-xs text-muted-foreground">
                          {formatArabicDate(file.createdAt ?? file.updatedAt)}
                        </td>
                        <td className="px-3 py-2.5">
                          {isLinked ? (
                            <span className="inline-flex items-center gap-1 rounded-md border border-primary/25 bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                              <Link2 className="h-3 w-3" />
                              <span>
                                مرتبط ({file.linkedCount}) ·{" "}
                                {file.linkedSources
                                  .map((s) => SOURCE_LABELS[s] ?? s)
                                  .join("، ")}
                              </span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-md border border-warning/35 bg-warning/10 px-2 py-0.5 text-xs font-semibold text-foreground">
                              <AlertTriangle className="h-3 w-3 text-warning" />
                              <span>ملف يتيم</span>
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`حذف ${file.name}`}
                            title={isLinked ? "تحذير: ملف مرتبط بسجل" : "حذف الملف"}
                            onClick={() => openDeleteModal([file], "selected")}
                            className="h-8 w-8 text-destructive hover:bg-destructive/10 hover:text-destructive"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </section>

        {/* Admin Storage Audit Log */}
        <section className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-sm">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10 text-primary">
              <History className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-base font-bold text-foreground">
                سجل تدقيق عمليات التخزين
              </h2>
              <p className="text-xs text-muted-foreground">
                آخر العمليات الإدارية المسجّلة (تعديل الحد، رفع، حذف، وحذف الملفات اليتيمة)
              </p>
            </div>
          </div>

          {!overview || overview.auditLogs.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
              لا توجد عمليات مسجّلة في سجل التدقيق بعد.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-border bg-background">
              <table className="w-full min-w-[600px] text-right text-xs">
                <thead className="border-b border-border bg-muted/40 text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">العملية</th>
                    <th className="px-4 py-2.5 font-semibold">الهدف</th>
                    <th className="px-4 py-2.5 font-semibold">بواسطة</th>
                    <th className="px-4 py-2.5 font-semibold">التاريخ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {overview.auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-muted/20">
                      <td className="px-4 py-2.5 font-semibold text-foreground">
                        {AUDIT_ACTION_LABELS[log.action] ?? log.action}
                      </td>
                      <td className="max-w-[260px] truncate px-4 py-2.5 font-mono text-muted-foreground" dir="ltr">
                        {log.target ?? "—"}
                      </td>
                      <td className="px-4 py-2.5 text-foreground">
                        {log.actorName ?? "admin"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-muted-foreground">
                        {formatArabicDate(log.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>

      {/* Safe Delete Confirmation Dialog */}
      <Dialog
        open={deleteModal.open}
        onOpenChange={(open) => {
          if (!deleting) {
            setDeleteModal((prev) => ({ ...prev, open }));
            if (!open) setConfirmForceLinked(false);
          }
        }}
      >
        <DialogContent className="sm:max-w-lg" dir="rtl">
          <DialogHeader className="text-right sm:text-right">
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <AlertTriangle className="h-5 w-5" />
              <span>
                {deleteModal.mode === "orphans"
                  ? `تأكيد حذف ${deleteModal.files.length} ملف يتيم`
                  : modalLinkedFiles.length > 0
                  ? "تحذير شديد: حذف ملفات مرتبطة بسجلات"
                  : `تأكيد حذف ${deleteModal.files.length} ملف`}
              </span>
            </DialogTitle>
            <DialogDescription className="text-right">
              {deleteModal.mode === "orphans"
                ? `سيتم حذف جميع الملفات غير المرتبطة بالمواد أو الإندنتات نهائياً من سلة parts-images، مما يسترد مساحة قدرها ${formatBytes(modalTotalBytes)}.`
                : `سيتم حذف ${deleteModal.files.length} ملف (${formatBytes(modalTotalBytes)}) نهائياً من سلة parts-images. لا يمكن التراجع عن هذا الإجراء.`}
            </DialogDescription>
          </DialogHeader>

          {modalLinkedFiles.length > 0 && (
            <div className="space-y-3 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
              <p className="font-bold">
                يوجد {modalLinkedFiles.length} ملف مرتبط فعلياً بسجلات في المواد أو الإندنتات. حذفها سيؤدي إلى كسر عرض الصور في تلك السجلات!
              </p>
              <label className="flex cursor-pointer items-start gap-2 text-foreground">
                <input
                  type="checkbox"
                  checked={confirmForceLinked}
                  onChange={(e) => setConfirmForceLinked(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-destructive"
                />
                <span>
                  أدرك تماماً أن هذه الملفات مرتبطة بسجلات حالية وأوافق على حذفها قسرياً وتسجيل العملية في سجل التدقيق.
                </span>
              </label>
            </div>
          )}

          <div className="max-h-40 overflow-y-auto rounded-lg border border-border bg-muted/30 p-2 text-xs">
            <ul className="space-y-1">
              {deleteModal.files.slice(0, 50).map((f) => (
                <li key={f.name} className="flex items-center justify-between gap-2">
                  <span className="truncate font-mono" dir="ltr">
                    {f.name}
                  </span>
                  <span className="shrink-0 font-mono text-muted-foreground" dir="ltr">
                    {formatBytes(f.sizeBytes)}
                  </span>
                </li>
              ))}
              {deleteModal.files.length > 50 && (
                <li className="pt-1 text-muted-foreground">
                  ... و{deleteModal.files.length - 50} ملف إضافي
                </li>
              )}
            </ul>
          </div>

          <DialogFooter className="gap-2 sm:justify-start">
            <Button
              variant="destructive"
              disabled={deleting || (modalLinkedFiles.length > 0 && !confirmForceLinked)}
              onClick={() => void handleConfirmDelete()}
              className="gap-1.5"
            >
              {deleting && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>
                {modalLinkedFiles.length > 0 ? "تأكيد الحذف القسري" : "تأكيد الحذف النهائي"}
              </span>
            </Button>
            <Button
              variant="outline"
              disabled={deleting}
              onClick={() => {
                setDeleteModal((prev) => ({ ...prev, open: false }));
                setConfirmForceLinked(false);
              }}
            >
              إلغاء
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Clear All Caches Confirmation Dialog */}
      <Dialog open={clearAllCachesOpen} onOpenChange={setClearAllCachesOpen}>
        <DialogContent className="sm:max-w-md" dir="rtl">
          <DialogHeader className="text-right sm:text-right">
            <DialogTitle>تأكيد تفريغ Cache Storage</DialogTitle>
            <DialogDescription className="text-right">
              سيتم حذف جميع مخازن Cache Storage مؤقتاً (مثل الصور والملفات الثابتة المخبأة). لن يتم المساس بقائمة العمليات المعلّقة{" "}
              <span className="font-mono" dir="ltr">offline-queue</span> أو ببيانات IndexedDB المحلية.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:justify-start">
            <Button
              variant="destructive"
              disabled={localBusy !== null}
              onClick={() => void handleClearAllCaches()}
              className="gap-1.5"
            >
              {localBusy === "__all_caches__" && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>تفريغ كل الكاش الآن</span>
            </Button>
            <Button
              variant="outline"
              disabled={localBusy !== null}
              onClick={() => setClearAllCachesOpen(false)}
            >
              إلغاء
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Centered In-Page Image Lightbox */}
      {lightbox && (
        <PartImageLightbox
          state={lightbox}
          onClose={() => setLightbox(null)}
          onSelectIndex={(idx) => {
            const nextFile = (filteredFiles.length > 0 ? filteredFiles : [])[idx];
            setLightbox((prev) => {
              if (!prev) return null;
              if (!nextFile) return { ...prev, index: idx };
              const srcLabel =
                nextFile.linkedCount > 0
                  ? `مرتبط (${nextFile.linkedSources.map((s) => SOURCE_LABELS[s] ?? s).join("، ")})`
                  : "ملف يتيم غير مرتبط";
              return {
                ...prev,
                index: idx,
                title: nextFile.name,
                subtitle: `${formatBytes(nextFile.sizeBytes)} · ${srcLabel}`,
              };
            });
          }}
        />
      )}
    </div>
  );
}
