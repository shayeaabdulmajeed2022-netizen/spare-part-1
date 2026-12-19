import {
  cachedRead,
  imageUrl,
  listHistoryMovements,
  listIndents,
  listMaterials,
  listStockMovements,
  type HistoryMovement,
  type Indent,
  type Material,
  type StockMovement,
} from "@/lib/parts-db";
import { listNotifications, TYPE_LABEL, type AppNotification } from "@/lib/notifications";
import { getTable, isOffline } from "@/lib/local-db";
import { PERMISSION_LABELS, type PermissionKey } from "@/lib/permissions";
import { canViewMaterialPrices, receiptUnitPrice } from "@/lib/material-prices";
import type { MaterialOrder } from "@/components/parts/OrdersTab";
import { listAppUsers } from "@/lib/users.functions";

export type AssistantSectionId =
  | "materials"
  | "visual_search"
  | "indents"
  | "local_orders"
  | "out_of_stock"
  | "stagnant"
  | "history"
  | "movements"
  | "notifications"
  | "auto_images"
  | "users"
  | "global";

export interface AssistantCardField {
  label: string;
  value: string;
  mono?: boolean;
}

export interface AssistantResultCard {
  id: string;
  section: AssistantSectionId;
  sectionLabel: string;
  title: string;
  subtitle?: string;
  badge?: { label: string; tone: "neutral" | "success" | "warning" | "danger" | "primary" };
  image?: string | null;
  fields: AssistantCardField[];
  to?: string;
  search?: Record<string, string>;
}

export interface AssistantResponse {
  section: AssistantSectionId;
  sectionLabel: string;
  text: string;
  notes?: string[];
  cards: AssistantResultCard[];
  source: "live" | "local" | "mixed" | "none";
  blocked?: "permission" | "mutation" | "secret";
  totalMatches?: number;
}

export interface AssistantAuthContext {
  can: (permission: PermissionKey) => boolean;
  isSuperAdmin: boolean;
  userId?: string | null;
  username?: string | null;
  departmentName?: string | null;
}

type LocalOrderRow = {
  id: number;
  purchase_order: string | null;
  purchase_requisition: string | null;
  material: string | null;
  linked_material_number: string | null;
  quantity_requested: number;
  unit_of_measure: string | null;
  short_text: string | null;
  manufacturer_part_no: string | null;
  total_value: number | null;
  release_date: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
};

type AppUserRow = {
  id: string;
  username: string;
  email: string | null;
  full_name: string | null;
  is_super_admin: boolean;
  department_role?: string;
  permissions: string[];
};

const SECTION_META: Record<
  Exclude<AssistantSectionId, "global">,
  { labelAr: string; labelEn: string; permission: PermissionKey; route: string }
> = {
  materials: { labelAr: "المواد", labelEn: "Materials", permission: "materials_view", route: "/" },
  visual_search: {
    labelAr: "البحث الذكي بالصورة",
    labelEn: "Visual search",
    permission: "visual_search_view",
    route: "/visual-search",
  },
  indents: {
    labelAr: "الإندنتات",
    labelEn: "Indents",
    permission: "indents_view",
    route: "/indents",
  },
  local_orders: {
    labelAr: "الطلبات المحلية",
    labelEn: "Local orders",
    permission: "local_orders_view",
    route: "/local-orders",
  },
  out_of_stock: {
    labelAr: "أصناف منتهية",
    labelEn: "Out of stock",
    permission: "expired_items_view",
    route: "/out-of-stock",
  },
  stagnant: {
    labelAr: "الأصناف التي لم تُصرف",
    labelEn: "Unissued items",
    permission: "unissued_items_view",
    route: "/stagnant",
  },
  history: {
    labelAr: "حركة الأصناف HISTORY",
    labelEn: "Item history",
    permission: "history_view",
    route: "/history",
  },
  movements: {
    labelAr: "أرشيف الحركة",
    labelEn: "Movement archive",
    permission: "movement_archive_view",
    route: "/movements",
  },
  notifications: {
    labelAr: "مركز الإشعارات",
    labelEn: "Notifications",
    permission: "notifications_view",
    route: "/notifications",
  },
  auto_images: {
    labelAr: "اقتراح صور للأصناف",
    labelEn: "Image suggestions",
    permission: "image_suggestions_view",
    route: "/auto-images",
  },
  users: {
    labelAr: "إدارة المستخدمين",
    labelEn: "Users",
    permission: "users_manage",
    route: "/users",
  },
};

function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[\u064B-\u065F]/g, "")
    .replace(/[^\p{L}\p{N}\s./_-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const MUTATION_RE =
  /(?:^|\s)(اضف|اضافه|انشئ|انشاء|سجل|احذف|حذف|امسح|مسح|عدل|تعديل|غير|تغيير|حدث|تحديث|امنح|اسحب|اعط|الغي|الغاء|اصرف|استورد|ارفع|add|create|insert|delete|remove|drop|update|edit|modify|change|reset|grant|revoke|approve|import|upload)(?:\s|$)/i;

const SECRET_RE =
  /(كلمه\s*المرور|كلمه\s*السر|الرمز\s*السري|باسورد|مفتاح\s*الاتصال|مفتاح\s*api|مفاتيح|توكن|اسرار|\.env|password|passwd|secret|api[_\s-]?key|service[_\s-]?role|access[_\s-]?token|refresh[_\s-]?token|private[_\s-]?key|lovable_api_key|firecrawl_api_key|supabase_service)/i;

const SECTION_PATTERNS: { id: Exclude<AssistantSectionId, "global">; score: number; re: RegExp }[] = [
  {
    id: "users",
    score: 12,
    re: /(مستخدمين|المستخدم|مستخدم|صلاحيات|الصلاحيات|ادوار|الدور|مشرف|ادمن|مدير\s*النظام|حسابات|الحسابات|\busers?\b|\broles?\b|\bpermissions?\b|\badmin\b)/i,
  },
  {
    id: "auto_images",
    score: 11,
    re: /(اقتراح\s*صور|اقتراحات\s*الصور|اقتراح\s*صوره|صور\s*ناقصه|بدون\s*صور|بدون\s*صوره|بلا\s*صور|مواد\s*بدون\s*صوره|ما\s*لها\s*صوره|توليد\s*صور|auto[\s-]?images?|image\s*suggestions?|missing\s*images?|without\s*images?)/i,
  },
  {
    id: "visual_search",
    score: 11,
    re: /(البحث\s*الذكي\s*بالصوره|بحث\s*بالصوره|بالصور|بالصوره|سجل\s*البحث\s*بالصوره|كاميرا|تطابق\s*الصور|\bocr\b|visual\s*search|image\s*search)/i,
  },
  {
    id: "notifications",
    score: 11,
    re: /(اشعارات|الاشعارات|اشعار|تنبيهات|التنبيهات|تنبيه|غير\s*مقروء|مقروءه|نفاد\s*الكميات|اشعارات\s*نفاد|\bnotifications?\b|\balerts?\b|\bunread\b)/i,
  },
  {
    id: "movements",
    score: 11,
    re: /(ارشيف\s*الحركه|الارشيف|مؤرشفه|مؤرشف|حركات\s*مؤرشفه|سجل\s*التغييرات|قبل\s*وبعد|الكميه\s*السابقه|الكميه\s*الجديده|\bmovement\s*archive\b|\bstock[_\s-]?movements?\b|\bmovements\b|\barchive\b)/i,
  },
  {
    id: "history",
    score: 11,
    re: /(\bhistory\b|هيستوري|هستوري|حركه\s*الاصناف|سجل\s*حركه|سجل\s*الحركه|عمليات\s*الصرف|عمليات\s*الاضافه|تاريخ\s*الحركه|تاريخ\s*الصرف)/i,
  },
  {
    id: "stagnant",
    score: 11,
    re: /(لم\s*تصرف|ما\s*انصرفت|ما\s*صرفت|راكده|الراكده|راكد|الركود|خامله|بدون\s*صرف|بلا\s*صرف|\bstagnant\b|\bunissued\b|not\s*issued)/i,
  },
  {
    id: "out_of_stock",
    score: 10,
    re: /(اصناف\s*منتهيه|منتهيه|منتهي|نفدت|نفذت|خلصت|خلص|مخلص|صفر|كميه\s*صفر|كميتها\s*صفر|غير\s*متوفر|غير\s*متوفره|نافده|\bout\s*of\s*stock\b|\bzero\s*qty\b|\bexpired\b)/i,
  },
  {
    id: "local_orders",
    score: 11,
    re: /(طلبات\s*محليه|الطلبات\s*المحليه|طلب\s*محلي|محلي|محليه|امر\s*شراء|اوامر\s*شراء|طلب\s*شراء|\blocal[_\s-]?orders?\b|\bpurchase\s*orders?\b|\bpo\b|\bpr\b)/i,
  },
  {
    id: "indents",
    score: 10,
    re: /(اندنتات|الاندنتات|اندنت|الاندنت|انتنت|حاله\s*التوريد|توريد\s*جزئي|توريد\s*كامل|مورده\s*جزئيا|مورده\s*بالكامل|مورد\s*جزئيا|المستلمه\s*فعليا|كميه\s*مستلمه|تم\s*توريد|\bindents?\b|\bsupplied\b|\bpartial\b)/i,
  },
  {
    id: "materials",
    score: 6,
    re: /(المواد|مواد|ماده|الصنف|اصناف|صنف|مخزون|المخزون|قطع\s*غيار|قطعه|موقع|المصنع|المصنعه|متوفر|متوفره|كميه|وصف|صوره|سعر|\bmaterials?\b|\binventory\b|\bstock\b|\bpart\b|\blocation\b)/i,
  },
];

const STOP_WORDS = new Set([
  "ما", "هو", "هي", "هل", "من", "في", "على", "عن", "الي", "إلي", "او", "و", "مع", "كل", "كم", "اين", "وين",
  "اعرض", "اعطني", "ابحث", "بحث", "شوف", "عرض", "قائمه", "تفاصيل", "معلومات", "معرفه", "اريد", "عايز", "ابي",
  "الخاص", "الخاصه", "ب", "ل", "التي", "الذي", "تم", "تمت", "لي", "عند", "هذا", "هذه", "تلك", "ذلك",
  "show", "find", "search", "list", "get", "what", "where", "which", "who", "how", "all", "for", "the", "and",
  "of", "in", "by", "with", "me", "my", "is", "are", "from", "to", "about", "any",
  "المواد", "مواد", "ماده", "الاصناف", "اصناف", "صنف", "المخزون", "مخزون", "متوفر", "متوفره", "غير", "منتهيه", "منتهي",
  "صفر", "خلصت", "خلص", "نفدت", "نفذت", "الاندنتات", "اندنتات", "اندنت", "توريد", "جزئي", "جزئيا", "كامل", "بالكامل",
  "مكتمل", "الطلبات", "طلبات", "المحليه", "محليه", "محلي", "طلب", "منجزه", "منجز", "الراكده", "راكده", "راكد", "تصرف",
  "انصرفت", "لم", "حركه", "الحركه", "هيستوري", "history", "ارشيف", "الارشيف", "مؤرشفه", "مؤرشف", "مؤرشفة",
  "الاشعارات", "اشعارات", "اشعار", "تنبيهات", "تنبيه", "مقروء", "مقروءه", "اقتراح", "اقتراحات", "صور", "صوره", "الصور",
  "الصوره", "بدون", "بلا", "ناقصه", "المستخدمين", "مستخدمين", "مستخدم", "صلاحيات", "الصلاحيات", "ادوار", "الدور",
  "رقم", "اسم", "موقع", "وصف", "حاله", "كميه", "كميات", "تاريخ", "اخر", "اول", "فتره", "سجل", "نتائج", "بحث",
  "الشركه", "المصنعه", "مصنعي", "المصنعي", "مطلوبه", "المطلوبه", "مستلمه", "فعليا", "الفعليه", "السابقه", "الجديده",
  "صرف", "اضافه", "تعديل", "مقارنه", "الذكي", "صوره", "بصوره", "بالصوره", "بالصور", "مركز", "صفحه", "قسم",
  "materials", "material", "indents", "indent", "local", "orders", "order", "out", "stock", "stagnant", "unissued",
  "movements", "movement", "archive", "notifications", "notification", "users", "user", "roles", "permissions",
  "visual", "image", "images", "suggestions", "missing", "auto", "latest", "last", "zero", "available", "unavailable",
  "partial", "complete", "unread", "read", "done", "pending", "item", "items", "date", "period", "year", "month",
  "week", "day", "today", "months", "years", "منذ", "اخر", "شهر", "شهور", "اشهر", "سنه", "سنوات", "يوم", "ايام", "اسبوع", "اسابيع",
  "اليوم", "امس", "هذه", "هذا", "خلال", "الماضي", "الماضيه",
]);

function extractSearchTerm(rawQuery: string): string {
  // Prefer explicit quoted strings first.
  const quoted = rawQuery.match(/["'«»]([^"'«»]{2,})["'«»]/);
  if (quoted?.[1]) return quoted[1].trim();
  // Prefer standalone part/document codes (letters/digits with - / . _).
  const tokens = rawQuery
    .replace(/[؟?،,!:;()[\]{}]/g, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const kept = tokens.filter((t) => {
    const norm = normalizeText(t);
    if (!norm) return false;
    if (STOP_WORDS.has(norm)) return false;
    if (/^(20\d{2})$/.test(norm)) return false;
    if (/^\d{1,2}$/.test(norm)) return false;
    if (/^\d{4}-\d{2}-\d{2}$/.test(norm)) return false;
    return norm.length >= 2 || /\d/.test(norm);
  });
  return kept.join(" ").trim();
}

function parseDateFilter(rawQuery: string): { since: string | null; year: number | null; label: string | null } {
  const n = normalizeText(rawQuery);
  const exact = rawQuery.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (exact?.[1]) return { since: exact[1], year: Number(exact[1].slice(0, 4)), label: exact[1] };

  const yearMatch = rawQuery.match(/\b(20\d{2})\b/);
  const now = new Date();
  if (/(اليوم|\btoday\b)/.test(n)) {
    const s = now.toISOString().slice(0, 10);
    return { since: s, year: null, label: "اليوم" };
  }
  if (/(اسبوع|الاسبوع|\bweek\b|7\s*ايام)/.test(n)) {
    const d = new Date(now);
    d.setDate(d.getDate() - 7);
    return { since: d.toISOString().slice(0, 10), year: null, label: "آخر 7 أيام" };
  }
  if (/(6\s*(شهور|اشهر|months?)|سته\s*اشهر|ستة\s*اشهر|نصف\s*سنه)/.test(n)) {
    const d = new Date(now);
    d.setMonth(d.getMonth() - 6);
    return { since: d.toISOString().slice(0, 10), year: null, label: "آخر 6 أشهر" };
  }
  if (/(3\s*(شهور|اشهر|months?)|ثلاثه\s*اشهر|ثلاثة\s*اشهر)/.test(n)) {
    const d = new Date(now);
    d.setMonth(d.getMonth() - 3);
    return { since: d.toISOString().slice(0, 10), year: null, label: "آخر 3 أشهر" };
  }
  if (/(سنه|عام|12\s*(شهرا|شهر)|\byear\b)/.test(n)) {
    const d = new Date(now);
    d.setFullYear(d.getFullYear() - 1);
    return { since: d.toISOString().slice(0, 10), year: null, label: "آخر سنة" };
  }
  if (/(شهر|الشهر|\bmonth\b|30\s*يوما?)/.test(n)) {
    const d = new Date(now);
    d.setMonth(d.getMonth() - 1);
    return { since: d.toISOString().slice(0, 10), year: null, label: "آخر شهر" };
  }
  if (yearMatch?.[1]) {
    const yr = Number(yearMatch[1]);
    return { since: null, year: yr, label: `سنة ${yr}` };
  }
  return { since: null, year: null, label: null };
}

function detectSection(rawQuery: string): AssistantSectionId {
  const n = normalizeText(rawQuery);
  let best: { id: Exclude<AssistantSectionId, "global">; score: number } | null = null;
  for (const p of SECTION_PATTERNS) {
    if (p.re.test(n)) {
      if (!best || p.score > best.score) best = { id: p.id, score: p.score };
    }
  }
  return best?.id ?? "global";
}

function matchesTerm(values: (string | number | null | undefined)[], term: string): boolean {
  if (!term) return true;
  const normTerm = normalizeText(term);
  const parts = normTerm.split(/\s+/).filter(Boolean);
  const hay = normalizeText(values.filter((v) => v != null).join(" "));
  if (!hay) return false;
  if (hay.includes(normTerm)) return true;
  return parts.every((p) => hay.includes(p));
}

function fmtDate(d?: string | null): string {
  if (!d) return "—";
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return d;
  return dt.toLocaleDateString("en-GB");
}

function fmtDateTime(d?: string | null): string {
  if (!d) return "—";
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return d;
  return dt.toLocaleString("en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

type LoadResult<T> = { rows: T[]; source: "live" | "local" | "none"; error?: string };

async function safeLoad<T>(
  tableName: string,
  loader: () => Promise<T[]>,
): Promise<LoadResult<T>> {
  const offline = isOffline();
  if (offline) {
    const cached = await getTable<T>(tableName);
    if (cached) return { rows: cached, source: "local" };
    return { rows: [], source: "none", error: "لا يوجد اتصال ولا توجد نسخة محلية محفوظة لهذا القسم" };
  }
  try {
    const rows = await loader();
    return { rows, source: "live" };
  } catch (err) {
    const cached = await getTable<T>(tableName);
    if (cached) return { rows: cached, source: "local" };
    return {
      rows: [],
      source: "none",
      error: err instanceof Error ? err.message : "تعذر قراءة البيانات",
    };
  }
}

async function fetchLocalOrdersRemote(): Promise<LocalOrderRow[]> {
  const { supabase } = await import("@/lib/department-client");
  const all: LocalOrderRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await (supabase as unknown as {
      from: (t: string) => {
        select: (c: string) => {
          order: (col: string, opts: { ascending: boolean }) => {
            range: (a: number, b: number) => Promise<{ data: LocalOrderRow[] | null; error: Error | null }>;
          };
        };
      };
    })
      .from("local_orders")
      .select("*")
      .order("id", { ascending: false })
      .range(from, from + 999);
    if (error) throw error;
    all.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return all;
}

async function fetchMaterialOrdersRemote(): Promise<MaterialOrder[]> {
  const { supabase } = await import("@/lib/department-client");
  const { data, error } = await supabase
    .from("material_orders")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as MaterialOrder[];
}

function materialCard(
  m: Material,
  showPrices?: boolean,
  priceMap?: Map<string, number>,
): AssistantResultCard {
  const firstImg = m.images?.[0] ? imageUrl(m.images[0]) : null;
  const fields: AssistantCardField[] = [
    { label: "رقم المادة", value: m.material_number, mono: true },
    { label: "الكمية", value: String(m.quantity ?? 0) },
    { label: "الموقع", value: m.location || "—" },
    { label: "الرقم المصنعي", value: m.manufacturer_number || "—", mono: true },
  ];
  if (m.description) fields.push({ label: "الوصف", value: m.description.slice(0, 140) });
  if (showPrices && priceMap?.has(m.material_number)) {
    fields.push({ label: "آخر سعر توريد", value: String(priceMap.get(m.material_number)) });
  }
  return {
    id: `mat-${m.id}`,
    section: "materials",
    sectionLabel: SECTION_META.materials.labelAr,
    title: m.name,
    subtitle: m.material_number,
    badge:
      (m.quantity ?? 0) <= 0
        ? { label: "غير متوفر (0)", tone: "danger" }
        : { label: `متوفر (${m.quantity})`, tone: "success" },
    image: firstImg,
    fields,
    to: "/",
    search: { q: m.material_number },
  };
}

function indentCard(i: Indent, matQtyMap: Map<string, number>): AssistantResultCard {
  const code = (i.code ?? "").trim();
  const current = code ? (matQtyMap.get(code) ?? 0) : 0;
  const baseline = i.baseline_qty ?? current;
  const liveSupplied = Math.max(0, current - baseline);
  const actual = i.supplied ? (i.actual_qty ?? i.supplied_qty ?? liveSupplied) : liveSupplied;
  const requested = i.quantity_no ?? 0;

  let badge: AssistantResultCard["badge"] = { label: i.status || "نشط", tone: "primary" };
  if (i.supplied || i.supply_status) {
    if (i.supply_status === "complete" || (requested > 0 && actual === requested)) {
      badge = { label: "توريد كامل", tone: "success" };
    } else if (i.supply_status === "over" || (requested > 0 && actual > requested)) {
      badge = { label: "توريد زائد", tone: "primary" };
    } else {
      badge = { label: "توريد جزئي", tone: "warning" };
    }
  } else if (liveSupplied > 0) {
    badge = { label: actual >= requested && requested > 0 ? "وصول كامل (بانتظار التأكيد)" : "وصول جزئي", tone: "warning" };
  }

  return {
    id: `ind-${i.id}`,
    section: "indents",
    sectionLabel: SECTION_META.indents.labelAr,
    title: `إندنت ${i.indent_no || i.id}`,
    subtitle: i.name_of_materials || i.code || undefined,
    badge,
    image: i.images?.[0] ? imageUrl(i.images[0]) : null,
    fields: [
      { label: "المادة", value: i.name_of_materials || i.description || "—" },
      { label: "الكود", value: i.code || "—", mono: true },
      { label: "المطلوب", value: String(requested) },
      { label: "المستلم فعلياً", value: String(actual) },
      { label: "حالة الطلب", value: i.status || (i.supplied ? "مورّد" : "نشط") },
      { label: "التاريخ", value: fmtDate(i.ordered_date) },
      ...(i.sp ? [{ label: "SP", value: i.sp, mono: true }] : []),
      ...(i.pr ? [{ label: "PR", value: i.pr, mono: true }] : []),
      ...(i.supply_note || i.note ? [{ label: "ملاحظة", value: (i.supply_note || i.note || "").slice(0, 120) }] : []),
    ],
    to: "/indents",
  };
}

function localOrderCard(o: LocalOrderRow, byNumber: Map<string, Material>): AssistantResultCard {
  const linked = byNumber.get((o.linked_material_number || o.material || "").trim());
  return {
    id: `lo-${o.id}`,
    section: "local_orders",
    sectionLabel: SECTION_META.local_orders.labelAr,
    title: o.purchase_order ? `PO ${o.purchase_order}` : `طلب محلي #${o.id}`,
    subtitle: linked?.name || o.short_text || o.material || undefined,
    badge: linked
      ? { label: "مرتبط بمادة", tone: "success" }
      : { label: "غير مرتبط", tone: "warning" },
    image: linked?.images?.[0] ? imageUrl(linked.images[0]) : null,
    fields: [
      { label: "رقم المادة", value: o.material || o.linked_material_number || "—", mono: true },
      { label: "PR", value: o.purchase_requisition || "—", mono: true },
      { label: "الكمية المطلوبة", value: `${o.quantity_requested}${o.unit_of_measure ? " " + o.unit_of_measure : ""}` },
      { label: "تاريخ الإصدار", value: fmtDate(o.release_date) },
      ...(o.manufacturer_part_no ? [{ label: "الرقم المصنعي", value: o.manufacturer_part_no, mono: true }] : []),
      ...(o.notes ? [{ label: "ملاحظات", value: o.notes.slice(0, 120) }] : []),
    ],
    to: "/local-orders",
  };
}

function historyCard(h: HistoryMovement): AssistantResultCard {
  const isOut = h.quantity < 0;
  return {
    id: `hist-${h.id}`,
    section: "history",
    sectionLabel: SECTION_META.history.labelAr,
    title: h.material_name || h.material_number,
    subtitle: h.material_number,
    badge: isOut
      ? { label: `صرف (${h.quantity})`, tone: "warning" }
      : { label: `إضافة/توريد (+${h.quantity})`, tone: "success" },
    fields: [
      { label: "رقم المادة", value: h.material_number, mono: true },
      { label: "الكمية", value: String(h.quantity) },
      { label: "تاريخ الحركة", value: fmtDate(h.posting_date) },
      ...(h.amount ? [{ label: "القيمة", value: String(h.amount) }] : []),
    ],
    to: "/history",
    search: { material: h.material_number },
  };
}

function stockMovementCard(m: StockMovement, matNames: Map<string, string>): AssistantResultCard {
  const inc = m.change > 0;
  return {
    id: `mov-${m.id}`,
    section: "movements",
    sectionLabel: SECTION_META.movements.labelAr,
    title: m.material_name || matNames.get(m.material_number) || m.material_number,
    subtitle: m.material_number,
    badge: inc
      ? { label: `زيادة (+${m.change})`, tone: "success" }
      : { label: `نقص (${m.change})`, tone: "danger" },
    fields: [
      { label: "رقم المادة", value: m.material_number, mono: true },
      { label: "الكمية السابقة", value: String(m.quantity_before) },
      { label: "الكمية الجديدة", value: String(m.quantity_after) },
      { label: "التاريخ", value: fmtDateTime(m.created_at) },
      ...(m.reason ? [{ label: "السبب", value: m.reason }] : []),
      ...(m.reference ? [{ label: "المرجع", value: m.reference, mono: true }] : []),
    ],
    to: "/movements",
  };
}

function notificationCard(n: AppNotification, matImages: Map<string, string | null>): AssistantResultCard {
  const tone =
    n.type === "out_of_stock" ? "danger" : n.type === "decrease" ? "warning" : "success";
  return {
    id: `notif-${n.id}`,
    section: "notifications",
    sectionLabel: SECTION_META.notifications.labelAr,
    title: n.title,
    subtitle: `${n.material_name || n.material_number} • ${n.read ? "مقروء" : "غير مقروء"}`,
    badge: { label: TYPE_LABEL[n.type], tone },
    image: matImages.get(n.material_number) ?? null,
    fields: [
      { label: "رقم المادة", value: n.material_number, mono: true },
      { label: "قبل ← بعد", value: `${n.quantity_before} ← ${n.quantity_after}` },
      { label: "التاريخ", value: fmtDateTime(n.created_at) },
      ...(n.actor ? [{ label: "بواسطة", value: n.actor }] : []),
      ...(n.body ? [{ label: "التفاصيل", value: n.body.slice(0, 120) }] : []),
    ],
    to: "/notifications",
    search: { q: n.material_number },
  };
}

function combineSources(sources: ("live" | "local" | "none")[]): AssistantResponse["source"] {
  const live = sources.includes("live");
  const local = sources.includes("local");
  if (live && local) return "mixed";
  if (live) return "live";
  if (local) return "local";
  return "none";
}

function permissionDeniedResponse(section: Exclude<AssistantSectionId, "global">): AssistantResponse {
  const meta = SECTION_META[section];
  return {
    section,
    sectionLabel: meta.labelAr,
    blocked: "permission",
    source: "none",
    text: `عذراً، لا تملك صلاحية الوصول إلى قسم «${meta.labelAr}» (${PERMISSION_LABELS[meta.permission]}). لا يمكن عرض أي بيانات من هذا القسم.`,
    cards: [],
  };
}

async function tryLoadPriceMap(auth: AssistantAuthContext, materials: Material[]) {
  if (!canViewMaterialPrices(auth.can) || !auth.userId || !materials.length) return new Map<string, number>();
  const map = new Map<string, number>();
  const key = `material-supply-prices:${auth.userId}`;
  try {
    const { get, del } = await import("idb-keyval");
    if (isOffline()) {
      const cached = await get<import("@/lib/material-prices").MaterialSupplyPrice[]>(key);
      for (const r of cached ?? []) {
        const unit = receiptUnitPrice(r);
        if (unit != null) map.set(r.material_number, unit);
      }
      return map;
    }
    const { supabase } = await import("@/lib/department-client");
    const { data, error } = await supabase.rpc("latest_material_supply_prices");
    if (error) {
      await del(key).catch(() => {});
      return map;
    }
    for (const r of data ?? []) {
      const unit = receiptUnitPrice(r as import("@/lib/material-prices").MaterialSupplyPrice);
      if (unit != null) map.set(r.material_number, unit);
    }
  } catch {
    // Prices are strictly optional and permission-gated.
  }
  return map;
}

export async function runAssistantQuery(
  rawQuery: string,
  auth: AssistantAuthContext,
): Promise<AssistantResponse> {
  const query = rawQuery.trim();
  if (!query) {
    return {
      section: "global",
      sectionLabel: "المساعد الذكي",
      source: "none",
      text: "اكتب اسم مادة، رقمها، رقم إندنت، أو اسم أي قسم للاستعلام.",
      cards: [],
    };
  }

  const norm = normalizeText(query);

  // 1) Block secret / credential / password disclosures unconditionally.
  if (SECRET_RE.test(norm)) {
    return {
      section: "global",
      sectionLabel: "حماية المعلومات",
      blocked: "secret",
      source: "none",
      text: "لا أستطيع عرض كلمات المرور، رموز الدخول، مفاتيح الاتصال، أو أي بيانات سرية وإعدادات حساسة.",
      cards: [],
    };
  }

  // 2) Block any create / edit / delete / permission-change requests unconditionally.
  if (MUTATION_RE.test(norm)) {
    return {
      section: "global",
      sectionLabel: "وضع القراءة فقط",
      blocked: "mutation",
      source: "none",
      text: "المساعد الذكي مخصص للقراءة والاستعلام فقط، ولا ينفذ أي عمليات إضافة أو تعديل أو حذف أو تغيير صلاحيات. يمكنك تنفيذ العملية من الصفحة المختصة مباشرة حسب صلاحياتك.",
      cards: [],
    };
  }

  const section = detectSection(query);
  const term = extractSearchTerm(query);
  const dateFilter = parseDateFilter(query);

  // Helper loaders strictly called AFTER checking permission.
  const loadMats = () => safeLoad("materials", listMaterials);

  // 3) Section-specific handlers
  if (section === "materials") {
    if (!auth.can("materials_view")) return permissionDeniedResponse("materials");
    const matRes = await loadMats();
    if (matRes.source === "none") {
      return {
        section,
        sectionLabel: SECTION_META.materials.labelAr,
        source: "none",
        text: matRes.error || "لا توجد بيانات مواد متاحة حالياً.",
        cards: [],
      };
    }
    const wantAvailable = /(متوفره|متوفر|موجوده|موجود|\bavailable\b|\bin\s*stock\b)/.test(norm) && !/غير\s*متوفر/.test(norm);
    const wantUnavailable = /(غير\s*متوفر|منتهيه|منتهي|صفر|نافد|\bunavailable\b|\bout\s*of\s*stock\b)/.test(norm);
    const filtered = matRes.rows.filter((m) => {
      if (wantUnavailable && (m.quantity ?? 0) > 0) return false;
      if (wantAvailable && (m.quantity ?? 0) <= 0) return false;
      return matchesTerm([m.name, m.material_number, m.manufacturer_number, m.description, m.location], term);
    });
    const showPrices = canViewMaterialPrices(auth.can);
    const priceMap = await tryLoadPriceMap(auth, filtered.slice(0, 12));
    return {
      section,
      sectionLabel: SECTION_META.materials.labelAr,
      source: matRes.source,
      totalMatches: filtered.length,
      text: filtered.length
        ? `تم العثور على ${filtered.length} مادة مطابقة${wantAvailable ? " (متوفرة)" : wantUnavailable ? " (غير متوفرة)" : ""}${term ? ` لـ «${term}»` : ""}.${filtered.length > 12 ? " يتم عرض أول 12 نتيجة." : ""}`
        : `لم يتم العثور على مواد مطابقة${term ? ` لـ «${term}»` : ""} في البيانات المتاحة.`,
      notes: showPrices ? undefined : ["الأسعار مخفية لأنها تتطلب صلاحية عرض أسعار الأصناف."],
      cards: filtered.slice(0, 12).map((m) => materialCard(m, showPrices, priceMap)),
    };
  }

  if (section === "visual_search") {
    if (!auth.can("visual_search_view")) return permissionDeniedResponse("visual_search");
    const notes = [
      "التطبيق لا يحفظ سجل استعلامات البحث بالصور (الصورة المرفوعة ونتائجها تُعرض مؤقتاً في الصفحة فقط).",
    ];
    if (!term) {
      return {
        section,
        sectionLabel: SECTION_META.visual_search.labelAr,
        source: "none",
        text: "لا يوجد سجل محفوظ لعمليات البحث بالصور السابقة في قاعدة البيانات. يمكنك تزويدي باسم المادة أو رقمها للبحث عنها هنا، أو فتح صفحة «البحث الذكي بالصورة» لرفع صورة جديدة.",
        notes,
        cards: [],
      };
    }
    const matRes = await loadMats();
    const matches = matRes.rows.filter((m) =>
      matchesTerm([m.name, m.material_number, m.manufacturer_number, m.description], term),
    );
    return {
      section,
      sectionLabel: SECTION_META.visual_search.labelAr,
      source: matRes.source,
      totalMatches: matches.length,
      text: matches.length
        ? `وجدت ${matches.length} مادة مطابقة لنص البحث «${term}» (مع صورها المرفقة إن وجدت).`
        : `لا توجد مواد مطابقة لـ «${term}».`,
      notes,
      cards: matches.slice(0, 10).map((m) => materialCard(m)),
    };
  }

  if (section === "indents") {
    if (!auth.can("indents_view")) return permissionDeniedResponse("indents");
    const [indRes, matRes] = await Promise.all([
      safeLoad("indents", listIndents),
      auth.can("materials_view") ? loadMats() : Promise.resolve<LoadResult<Material>>({ rows: [], source: "none" }),
    ]);
    if (indRes.source === "none") {
      return {
        section,
        sectionLabel: SECTION_META.indents.labelAr,
        source: "none",
        text: indRes.error || "لا توجد بيانات إندنتات متاحة حالياً.",
        cards: [],
      };
    }
    const matQtyMap = new Map<string, number>();
    for (const m of matRes.rows) {
      const k = String(m.material_number ?? "").trim();
      if (k) matQtyMap.set(k, (matQtyMap.get(k) ?? 0) + (m.quantity ?? 0));
    }
    const wantPartial = /(جزئي|جزئيا|\bpartial\b)/.test(norm);
    const wantComplete = /(كامل|بالكامل|مكتمل|\bcomplete\b)/.test(norm);
    const filtered = indRes.rows.filter((i) => {
      const code = (i.code ?? "").trim();
      const current = code ? (matQtyMap.get(code) ?? 0) : 0;
      const baseline = i.baseline_qty ?? current;
      const liveSupplied = Math.max(0, current - baseline);
      const actual = i.supplied ? (i.actual_qty ?? i.supplied_qty ?? liveSupplied) : liveSupplied;
      const req = i.quantity_no ?? 0;
      const isComplete = i.supply_status === "complete" || (req > 0 && actual >= req && actual > 0);
      const isPartial = i.supply_status === "partial" || (actual > 0 && req > 0 && actual < req);
      if (wantPartial && !isPartial) return false;
      if (wantComplete && !isComplete) return false;
      return matchesTerm([i.indent_no, i.code, i.name_of_materials, i.description, i.sp, i.pr, i.status, i.note], term);
    });
    const suppliedCount = indRes.rows.filter((i) => i.supplied).length;
    return {
      section,
      sectionLabel: SECTION_META.indents.labelAr,
      source: combineSources([indRes.source, matRes.source]),
      totalMatches: filtered.length,
      text: filtered.length
        ? `تم العثور على ${filtered.length} إندنت مطابق (إجمالي الإندنتات: ${indRes.rows.length}، المؤكَّد توريدها: ${suppliedCount}).`
        : `لم يتم العثور على إندنتات مطابقة${term ? ` لـ «${term}»` : ""}.`,
      notes: auth.can("materials_view")
        ? undefined
        : ["تم حساب التوريد من سجل الإندنتات فقط لعدم توفر صلاحية عرض المواد."],
      cards: filtered.slice(0, 12).map((i) => indentCard(i, matQtyMap)),
    };
  }

  if (section === "local_orders") {
    if (!auth.can("local_orders_view")) return permissionDeniedResponse("local_orders");
    const [loRes, matRes] = await Promise.all([
      safeLoad("local_orders", () => cachedRead<LocalOrderRow>("local_orders", fetchLocalOrdersRemote)),
      auth.can("materials_view") ? loadMats() : Promise.resolve<LoadResult<Material>>({ rows: [], source: "none" }),
    ]);
    if (loRes.source === "none") {
      return {
        section,
        sectionLabel: SECTION_META.local_orders.labelAr,
        source: "none",
        text: loRes.error || "لا توجد بيانات طلبات محلية متاحة حالياً.",
        cards: [],
      };
    }
    const byNumber = new Map<string, Material>();
    for (const m of matRes.rows) byNumber.set(String(m.material_number).trim(), m);
    const wantLinked = /(مرتبط|مربوط|\blinked\b)/.test(norm) && !/غير\s*مرتبط/.test(norm);
    const wantUnlinked = /(غير\s*مرتبط|غير\s*مربوط|\bunlinked\b)/.test(norm);
    const filtered = loRes.rows.filter((o) => {
      const m = byNumber.get((o.linked_material_number || o.material || "").trim());
      if (wantLinked && !m) return false;
      if (wantUnlinked && m) return false;
      if (dateFilter.since && (!o.release_date || o.release_date < dateFilter.since)) return false;
      if (dateFilter.year && (!o.release_date || !o.release_date.startsWith(String(dateFilter.year)))) return false;
      return matchesTerm(
        [o.purchase_order, o.purchase_requisition, o.material, o.linked_material_number, o.short_text, o.manufacturer_part_no, o.notes, m?.name],
        term,
      );
    });
    const notes = [
      "ملاحظة: جدول الطلبات المحلية (local_orders) لا يحتوي على حقل حالة إنجاز (منجز/غير منجز)؛ الحالة المسجلة هي ربط الطلب بالمادة والملاحظات النصية فقط.",
    ];
    return {
      section,
      sectionLabel: SECTION_META.local_orders.labelAr,
      source: combineSources([loRes.source, matRes.source]),
      totalMatches: filtered.length,
      text: filtered.length
        ? `تم العثور على ${filtered.length} طلب محلي مطابق${dateFilter.label ? ` (${dateFilter.label})` : ""}.`
        : `لم يتم العثور على طلبات محلية مطابقة${term ? ` لـ «${term}»` : ""}.`,
      notes,
      cards: filtered.slice(0, 12).map((o) => localOrderCard(o, byNumber)),
    };
  }

  if (section === "out_of_stock") {
    if (!auth.can("expired_items_view")) return permissionDeniedResponse("out_of_stock");
    const [matRes, ordRes] = await Promise.all([
      loadMats(),
      safeLoad("material_orders", () => cachedRead<MaterialOrder>("material_orders", fetchMaterialOrdersRemote)),
    ]);
    if (matRes.source === "none") {
      return {
        section,
        sectionLabel: SECTION_META.out_of_stock.labelAr,
        source: "none",
        text: matRes.error || "لا توجد بيانات مواد لحساب الأصناف المنتهية.",
        cards: [],
      };
    }
    const orderStatus = new Map<string, MaterialOrder>();
    for (const o of ordRes.rows) orderStatus.set(o.material_number.trim(), o);
    const zeroItems = matRes.rows.filter((m) => (m.quantity ?? 0) === 0);
    const filtered = zeroItems.filter((m) =>
      matchesTerm([m.name, m.material_number, m.manufacturer_number, m.location, m.description], term),
    );
    const cards = filtered.slice(0, 12).map((m) => {
      const card = materialCard(m);
      const ord = orderStatus.get(m.material_number.trim());
      card.section = "out_of_stock";
      card.sectionLabel = SECTION_META.out_of_stock.labelAr;
      card.to = "/out-of-stock";
      card.search = undefined;
      if (ord) {
        card.fields.push({
          label: "حالة طلب التوفير",
          value: ord.status === "ordered" ? `تم الطلب (${ord.requested_qty})` : `لم يتم الطلب (${ord.requested_qty})`,
        });
      }
      return card;
    });
    return {
      section,
      sectionLabel: SECTION_META.out_of_stock.labelAr,
      source: combineSources([matRes.source, ordRes.source]),
      totalMatches: filtered.length,
      text: filtered.length
        ? `يوجد ${filtered.length} صنف كميته صفر${term ? ` مطابق لـ «${term}»` : ""} (إجمالي الأصناف المنتهية: ${zeroItems.length}).`
        : zeroItems.length
        ? `لا يوجد صنف منتهٍ مطابق لـ «${term}» (إجمالي الأصناف المنتهية: ${zeroItems.length}).`
        : "لا توجد أصناف منتهية (كمية صفر) حالياً.",
      cards,
    };
  }

  if (section === "stagnant") {
    if (!auth.can("unissued_items_view")) return permissionDeniedResponse("stagnant");
    const histRes = await safeLoad("stagnant_movements", listHistoryMovements);
    if (histRes.source === "none") {
      return {
        section,
        sectionLabel: SECTION_META.stagnant.labelAr,
        source: "none",
        text: histRes.error || "لا توجد سجلات حركة لحساب الأصناف التي لم تُصرف.",
        cards: [],
      };
    }
    const agg = new Map<string, { name: string; lastAny: string | null; lastOut: string | null; outCount: number; totalOut: number }>();
    for (const h of histRes.rows) {
      const k = h.material_number;
      const cur = agg.get(k) ?? { name: h.material_name || k, lastAny: null, lastOut: null, outCount: 0, totalOut: 0 };
      if (!cur.lastAny || h.posting_date > cur.lastAny) cur.lastAny = h.posting_date;
      if (h.quantity < 0) {
        cur.outCount += 1;
        cur.totalOut += Math.abs(h.quantity);
        if (!cur.lastOut || h.posting_date > cur.lastOut) cur.lastOut = h.posting_date;
      }
      if (!cur.name && h.material_name) cur.name = h.material_name;
      agg.set(k, cur);
    }
    const cutoff = dateFilter.since
      ? dateFilter.since
      : (() => {
          const d = new Date();
          d.setMonth(d.getMonth() - 6);
          return d.toISOString().slice(0, 10);
        })();
    const list = Array.from(agg.entries())
      .map(([code, v]) => ({ code, ...v }))
      .filter((r) => {
        const noIssueInPeriod = !r.lastOut || r.lastOut < cutoff;
        if (!noIssueInPeriod) return false;
        return matchesTerm([r.code, r.name], term);
      })
      .sort((a, b) => (a.lastOut ?? "").localeCompare(b.lastOut ?? ""));
    return {
      section,
      sectionLabel: SECTION_META.stagnant.labelAr,
      source: histRes.source,
      totalMatches: list.length,
      text: list.length
        ? `تم العثور على ${list.length} صنف لم تُسجَّل له حركة صرف منذ ${cutoff}${dateFilter.label ? ` (${dateFilter.label})` : " (افتراضياً: آخر 6 أشهر)"}.`
        : `لا توجد أصناف مطابقة بلا حركة صرف منذ ${cutoff}.`,
      cards: list.slice(0, 12).map((r) => ({
        id: `stag-${r.code}`,
        section: "stagnant",
        sectionLabel: SECTION_META.stagnant.labelAr,
        title: r.name,
        subtitle: r.code,
        badge: r.lastOut
          ? { label: `آخر صرف: ${fmtDate(r.lastOut)}`, tone: "warning" }
          : { label: "لم يُصرف إطلاقاً", tone: "danger" },
        fields: [
          { label: "رقم المادة", value: r.code, mono: true },
          { label: "آخر حركة مسجلة", value: fmtDate(r.lastAny) },
          { label: "آخر صرف", value: fmtDate(r.lastOut) },
          { label: "إجمالي المصروف المسجل", value: String(r.totalOut) },
        ],
        to: "/stagnant",
      })),
    };
  }

  if (section === "history") {
    if (!auth.can("history_view")) return permissionDeniedResponse("history");
    const histRes = await safeLoad("stagnant_movements", listHistoryMovements);
    if (histRes.source === "none") {
      return {
        section,
        sectionLabel: SECTION_META.history.labelAr,
        source: "none",
        text: histRes.error || "لا توجد بيانات حركة في HISTORY حالياً.",
        cards: [],
      };
    }
    const wantOut = /(صرف|مسحوب|سحب|منصرف|\bissue\b|\bout\b)/.test(norm);
    const wantIn = /(اضافه|توريد|استلام|دخول|\bin\b|\breceipt\b)/.test(norm);
    const filtered = histRes.rows.filter((h) => {
      if (wantOut && !wantIn && h.quantity >= 0) return false;
      if (wantIn && !wantOut && h.quantity <= 0) return false;
      if (dateFilter.since && h.posting_date < dateFilter.since) return false;
      if (dateFilter.year && !h.posting_date.startsWith(String(dateFilter.year))) return false;
      return matchesTerm([h.material_number, h.material_name], term);
    });
    const notes = [
      "ملاحظة: جدول HISTORY (stagnant_movements) لا يخزّن الكمية السابقة/الجديدة أو اسم المستخدم المنفذ للحركة؛ الكميات قبل/بعد توجد في قسم «أرشيف الحركة» فقط.",
    ];
    return {
      section,
      sectionLabel: SECTION_META.history.labelAr,
      source: histRes.source,
      totalMatches: filtered.length,
      text: filtered.length
        ? `تم العثور على ${filtered.length} حركة في HISTORY${dateFilter.label ? ` (${dateFilter.label})` : ""}${term ? ` لـ «${term}»` : ""}.`
        : `لا توجد حركات مطابقة في HISTORY${term ? ` لـ «${term}»` : ""}.`,
      notes,
      cards: filtered.slice(0, 12).map(historyCard),
    };
  }

  if (section === "movements") {
    if (!auth.can("movement_archive_view")) return permissionDeniedResponse("movements");
    const [movRes, matRes] = await Promise.all([
      safeLoad("stock_movements", listStockMovements),
      auth.can("materials_view") ? loadMats() : Promise.resolve<LoadResult<Material>>({ rows: [], source: "none" }),
    ]);
    if (movRes.source === "none") {
      return {
        section,
        sectionLabel: SECTION_META.movements.labelAr,
        source: "none",
        text: movRes.error || "لا توجد حركات مؤرشفة متاحة حالياً.",
        cards: [],
      };
    }
    const matNames = new Map<string, string>();
    for (const m of matRes.rows) matNames.set(m.material_number, m.name);
    const filtered = movRes.rows.filter((m) => {
      if (dateFilter.since && m.created_at.slice(0, 10) < dateFilter.since) return false;
      if (dateFilter.year && !m.created_at.startsWith(String(dateFilter.year))) return false;
      return matchesTerm([m.material_number, m.material_name, matNames.get(m.material_number), m.reason, m.reference], term);
    });
    return {
      section,
      sectionLabel: SECTION_META.movements.labelAr,
      source: combineSources([movRes.source, matRes.source]),
      totalMatches: filtered.length,
      text: filtered.length
        ? `تم العثور على ${filtered.length} حركة في «أرشيف الحركة» (منفصلة تماماً عن HISTORY)${dateFilter.label ? ` (${dateFilter.label})` : ""}.`
        : `لا توجد حركات مؤرشفة مطابقة${term ? ` لـ «${term}»` : ""}.`,
      notes: ["سجل أرشيف الحركة (stock_movements) يعرض الكمية قبل وبعد التغيير والسبب والمرجع، ولا يخزّن عموداً منفصلاً للمستخدم المنفذ."],
      cards: filtered.slice(0, 12).map((m) => stockMovementCard(m, matNames)),
    };
  }

  if (section === "notifications") {
    if (!auth.can("notifications_view")) return permissionDeniedResponse("notifications");
    const [notifRes, matRes] = await Promise.all([
      safeLoad("notifications", () => listNotifications(2000)),
      auth.can("materials_view") ? loadMats() : Promise.resolve<LoadResult<Material>>({ rows: [], source: "none" }),
    ]);
    if (notifRes.source === "none") {
      return {
        section,
        sectionLabel: SECTION_META.notifications.labelAr,
        source: "none",
        text: notifRes.error || "لا توجد إشعارات متاحة حالياً.",
        cards: [],
      };
    }
    const matImages = new Map<string, string | null>();
    for (const m of matRes.rows) matImages.set(m.material_number, m.images?.[0] ? imageUrl(m.images[0]) : null);
    const wantOut = /(نفاد|نفذ|منتهي|صفر|out[_\s-]?of[_\s-]?stock)/.test(norm);
    const wantUnread = /(غير\s*مقروء|غير\s*مقروءه|جديده|\bunread\b)/.test(norm);
    const wantRead = /(مقروء|مقروءه|\bread\b)/.test(norm) && !wantUnread;
    const filtered = notifRes.rows.filter((n) => {
      if (wantOut && n.type !== "out_of_stock") return false;
      if (wantUnread && n.read) return false;
      if (wantRead && !n.read) return false;
      if (dateFilter.since && n.created_at.slice(0, 10) < dateFilter.since) return false;
      if (dateFilter.year && !n.created_at.startsWith(String(dateFilter.year))) return false;
      return matchesTerm([n.title, n.body, n.material_number, n.material_name, n.actor], term);
    });
    const unreadCount = notifRes.rows.filter((n) => !n.read).length;
    return {
      section,
      sectionLabel: SECTION_META.notifications.labelAr,
      source: combineSources([notifRes.source, matRes.source]),
      totalMatches: filtered.length,
      text: filtered.length
        ? `تم العثور على ${filtered.length} إشعار${wantOut ? " نفاد" : ""}${wantUnread ? " غير مقروء" : ""} (إجمالي غير المقروء: ${unreadCount}).`
        : "لا توجد إشعارات مطابقة لطلبك.",
      cards: filtered.slice(0, 12).map((n) => notificationCard(n, matImages)),
    };
  }

  if (section === "auto_images") {
    if (!auth.can("image_suggestions_view")) return permissionDeniedResponse("auto_images");
    const matRes = await loadMats();
    if (matRes.source === "none") {
      return {
        section,
        sectionLabel: SECTION_META.auto_images.labelAr,
        source: "none",
        text: matRes.error || "لا توجد بيانات مواد لفحص الصور.",
        cards: [],
      };
    }
    const wantWithImages = /(لديها\s*صور|تحتوي\s*صور|مع\s*صور|لها\s*صوره|مرفقه)/.test(norm);
    const list = matRes.rows.filter((m) => {
      const hasImg = Array.isArray(m.images) && m.images.length > 0;
      if (wantWithImages ? !hasImg : hasImg) return false;
      return matchesTerm([m.name, m.material_number, m.manufacturer_number, m.description], term);
    });
    const missingTotal = matRes.rows.filter((m) => !m.images?.length).length;
    const withTotal = matRes.rows.length - missingTotal;
    return {
      section,
      sectionLabel: SECTION_META.auto_images.labelAr,
      source: matRes.source,
      totalMatches: list.length,
      text: wantWithImages
        ? `تم العثور على ${list.length} مادة لديها صور محفوظة (إجمالي المواد بصور: ${withTotal}).`
        : `يوجد ${list.length} صنف بدون صور ومؤهَّل لاقتراح الصور (إجمالي بدون صور: ${missingTotal} من ${matRes.rows.length}).`,
      notes: [
        "الاقتراحات قيد المراجعة في صفحة «اقتراح صور للأصناف» تبقى مؤقتة في الذاكرة ولا تُحفظ في قاعدة البيانات إلا بعد الموافقة عليها وإضافتها للصنف.",
      ],
      cards: list.slice(0, 12).map((m) => {
        const card = materialCard(m);
        card.section = "auto_images";
        card.sectionLabel = SECTION_META.auto_images.labelAr;
        card.to = "/auto-images";
        card.search = undefined;
        card.badge = m.images?.length
          ? { label: `صورة محفوظة (${m.images.length})`, tone: "success" }
          : { label: "بانتظار صورة", tone: "warning" };
        return card;
      }),
    };
  }

  if (section === "users") {
    if (!auth.can("users_manage")) return permissionDeniedResponse("users");
    if (isOffline()) {
      return {
        section,
        sectionLabel: SECTION_META.users.labelAr,
        source: "none",
        text: "عرض بيانات المستخدمين يتطلب اتصالاً بالإنترنت (لا يتم تخزين حسابات المستخدمين محلياً).",
        cards: [],
      };
    }
    try {
      const users = (await listAppUsers()) as AppUserRow[];
      const filtered = users.filter((u) =>
        matchesTerm([u.username, u.full_name, u.email, u.department_role, u.is_super_admin ? "super admin" : ""], term),
      );
      return {
        section,
        sectionLabel: SECTION_META.users.labelAr,
        source: "live",
        totalMatches: filtered.length,
        text: filtered.length
          ? `تم العثور على ${filtered.length} مستخدم ضمن نطاق صلاحياتك (للقراءة فقط دون أي كلمات مرور).`
          : `لا يوجد مستخدم مطابق لـ «${term}».`,
        notes: ["لا يمكن للمساعد تعديل الصلاحيات أو كلمات المرور أو بيانات الحسابات."],
        cards: filtered.slice(0, 12).map((u) => ({
          id: `usr-${u.id}`,
          section: "users",
          sectionLabel: SECTION_META.users.labelAr,
          title: u.full_name || u.username,
          subtitle: u.email || u.username,
          badge: u.is_super_admin
            ? { label: "Super Admin", tone: "primary" }
            : u.department_role === "manager"
            ? { label: "مسؤول قسم", tone: "success" }
            : { label: "عضو", tone: "neutral" },
          fields: [
            { label: "اسم المستخدم", value: u.username, mono: true },
            { label: "عدد الصلاحيات", value: String(u.permissions?.length ?? 0) },
            {
              label: "أبرز الصلاحيات",
              value: u.is_super_admin
                ? "كامل الصلاحيات"
                : (u.permissions ?? [])
                    .slice(0, 5)
                    .map((p) => PERMISSION_LABELS[p as PermissionKey] ?? p)
                    .join("، ") || "لا توجد صلاحيات مضافة",
            },
          ],
          to: "/users",
        })),
      };
    } catch (err) {
      return {
        section,
        sectionLabel: SECTION_META.users.labelAr,
        source: "none",
        text: err instanceof Error ? `تعذر قراءة قائمة المستخدمين: ${err.message}` : "تعذر قراءة قائمة المستخدمين.",
        cards: [],
      };
    }
  }

  // 4) Global cross-section search across every section the user is permitted to view.
  const cards: AssistantResultCard[] = [];
  const sources: ("live" | "local" | "none")[] = [];
  const summaryParts: string[] = [];

  if (auth.can("materials_view")) {
    const r = await loadMats();
    sources.push(r.source);
    const m = r.rows.filter((x) => matchesTerm([x.name, x.material_number, x.manufacturer_number, x.description, x.location], term || query));
    if (m.length) {
      summaryParts.push(`المواد (${m.length})`);
      cards.push(...m.slice(0, 4).map((x) => materialCard(x)));
    }
  }
  if (auth.can("indents_view")) {
    const r = await safeLoad("indents", listIndents);
    sources.push(r.source);
    const m = r.rows.filter((x) => matchesTerm([x.indent_no, x.code, x.name_of_materials, x.description, x.sp, x.pr], term || query));
    if (m.length) {
      summaryParts.push(`الإندنتات (${m.length})`);
      cards.push(...m.slice(0, 3).map((x) => indentCard(x, new Map())));
    }
  }
  if (auth.can("local_orders_view")) {
    const r = await safeLoad("local_orders", () => cachedRead<LocalOrderRow>("local_orders", fetchLocalOrdersRemote));
    sources.push(r.source);
    const m = r.rows.filter((x) => matchesTerm([x.purchase_order, x.purchase_requisition, x.material, x.short_text, x.manufacturer_part_no], term || query));
    if (m.length) {
      summaryParts.push(`الطلبات المحلية (${m.length})`);
      cards.push(...m.slice(0, 3).map((x) => localOrderCard(x, new Map())));
    }
  }
  if (auth.can("history_view")) {
    const r = await safeLoad("stagnant_movements", listHistoryMovements);
    sources.push(r.source);
    const m = r.rows.filter((x) => matchesTerm([x.material_number, x.material_name], term || query));
    if (m.length) {
      summaryParts.push(`HISTORY (${m.length})`);
      cards.push(...m.slice(0, 2).map(historyCard));
    }
  }
  if (auth.can("movement_archive_view")) {
    const r = await safeLoad("stock_movements", listStockMovements);
    sources.push(r.source);
    const m = r.rows.filter((x) => matchesTerm([x.material_number, x.material_name, x.reason, x.reference], term || query));
    if (m.length) {
      summaryParts.push(`أرشيف الحركة (${m.length})`);
      cards.push(...m.slice(0, 2).map((x) => stockMovementCard(x, new Map())));
    }
  }
  if (auth.can("notifications_view")) {
    const r = await safeLoad("notifications", () => listNotifications(500));
    sources.push(r.source);
    const m = r.rows.filter((x) => matchesTerm([x.title, x.body, x.material_number, x.material_name], term || query));
    if (m.length) {
      summaryParts.push(`الإشعارات (${m.length})`);
      cards.push(...m.slice(0, 2).map((x) => notificationCard(x, new Map())));
    }
  }

  const combinedSource = combineSources(sources);
  if (combinedSource === "none") {
    return {
      section: "global",
      sectionLabel: "بحث شامل",
      source: "none",
      text: "لا توجد بيانات متاحة حالياً (تحقق من الاتصال بقاعدة البيانات Supabase أو من وجود نسخة محلية محفوظة في الجهاز).",
      cards: [],
    };
  }

  return {
    section: "global",
    sectionLabel: "بحث شامل",
    source: combinedSource,
    totalMatches: cards.length,
    text: cards.length
      ? `نتائج البحث الشامل لـ «${term || query}» عبر الأقسام المصرّح لك بها: ${summaryParts.join(" • ")}.`
      : `لم يتم العثور على نتائج مطابقة لـ «${term || query}» في أي قسم مصرّح لك بالوصول إليه.`,
    cards,
  };
}

export function getSuggestedPrompts(auth: AssistantAuthContext, english = false): { label: string; query: string }[] {
  const list: { label: string; query: string; permission: PermissionKey }[] = [
    {
      label: english ? "Unavailable materials" : "المواد غير المتوفرة",
      query: "المواد غير المتوفرة",
      permission: "materials_view",
    },
    {
      label: english ? "Partial indents" : "الإندنتات الموردة جزئياً",
      query: "الإندنتات الموردة جزئياً",
      permission: "indents_view",
    },
    {
      label: english ? "Local orders" : "الطلبات المحلية",
      query: "اعرض الطلبات المحلية",
      permission: "local_orders_view",
    },
    {
      label: english ? "Out-of-stock items" : "الأصناف المنتهية",
      query: "الأصناف المنتهية",
      permission: "expired_items_view",
    },
    {
      label: english ? "Unissued 6m" : "أصناف لم تُصرف آخر 6 أشهر",
      query: "الأصناف التي لم تصرف آخر 6 شهور",
      permission: "unissued_items_view",
    },
    {
      label: english ? "Latest HISTORY" : "آخر حركات HISTORY",
      query: "آخر حركات HISTORY",
      permission: "history_view",
    },
    {
      label: english ? "Movement archive" : "أرشيف الحركة",
      query: "أرشيف الحركة",
      permission: "movement_archive_view",
    },
    {
      label: english ? "Out-of-stock alerts" : "إشعارات نفاد الكميات",
      query: "إشعارات نفاد الكميات",
      permission: "notifications_view",
    },
    {
      label: english ? "Missing images" : "أصناف بدون صور",
      query: "الأصناف بدون صور",
      permission: "image_suggestions_view",
    },
    {
      label: english ? "Users & roles" : "المستخدمون والصلاحيات",
      query: "المستخدمين والصلاحيات",
      permission: "users_manage",
    },
  ];
  return list.filter((x) => auth.can(x.permission)).map(({ label, query }) => ({ label, query }));
}
