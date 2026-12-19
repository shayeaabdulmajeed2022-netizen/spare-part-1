import { imageUrl, type HistoryMovement, type Indent, type Material, type StockMovement } from "@/lib/parts-db";
import { TYPE_LABEL, type AppNotification } from "@/lib/notifications";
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
  images?: string[];
  fields: AssistantCardField[];
  to?: string;
  search?: Record<string, string>;
}

export interface AssistantSectionGroup {
  section: Exclude<AssistantSectionId, "global">;
  label: string;
  total: number;
  source: "live" | "local" | "none";
  cards: AssistantResultCard[];
}

export interface AssistantConversationContext {
  /** Exact active material number/code from the current conversation when unambiguously resolved. */
  materialNumber?: string | null;
  /** Human-readable material name matching materialNumber. */
  materialName?: string | null;
  /** Last non-empty search term from the current conversation. */
  lastTerm?: string | null;
  /** Last active section id. */
  lastSection?: AssistantSectionId;
  /** Last matched indent number when user queried an indent directly. */
  indentNo?: string | null;
}

export interface AssistantResponse {
  section: AssistantSectionId;
  sectionLabel: string;
  text: string;
  notes?: string[];
  cards: AssistantResultCard[];
  /** Grouped strictly by source page when searching multiple sections (global mode). */
  sectionGroups?: AssistantSectionGroup[];
  /** Offered when default Materials search finds nothing (never auto-expands to all pages). */
  offerGlobalQuery?: string;
  /** Active conversation subject label when a follow-up query reused prior chat context. */
  contextApplied?: string;
  /** Updated conversation subject context to pass into the next turn. */
  nextContext?: AssistantConversationContext | null;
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

/** Sanitize user term before placing inside PostgREST `.or()` `ilike` filters. */
function safeFilterTerm(raw: string): string {
  return raw.replace(/[,()"'*%\\%]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
}

const MUTATION_RE =
  /(?:^|\s)(اضف|اضافه|انشئ|انشاء|احذف|حذف|امسح|مسح|عدل|تعديل|تغيير|تحديث|امنح|اسحب|اعط|الغي|الغاء|اصرف|استورد|ارفع|سجل(?!\s+(?:ال)?(?:حركه|بحث|اصناف|اشعارات|اندنتات|طلبات|تغييرات|مستخدمين|دخول|تطبيق|نظام|استعلامات|مواد|سابق))|غير(?!\s+(?:ال)?(?:متوفر|موجود|مقروء|منجز|مكتمل|مرتبط|مصروف|مسجل|مضاف|مستخدم|محدد|مطابق|فعال|نشط|معروف|صحيح|واضح|متاح|مدعوم|مسموح|مؤكد|مؤرشف|مورد|صالح|كافي|ظاهر))|add|create|insert|delete|remove|drop|update|edit|modify|change|reset|grant|revoke|approve|import|upload)(?:\s|$)/i;

const SECRET_RE =
  /(كلمه\s*المرور|كلمه\s*السر|الرمز\s*السري|باسورد|مفتاح\s*الاتصال|مفتاح\s*api|مفاتيح|توكن|اسرار|\.env|password|passwd|secret|api[_\s-]?key|service[_\s-]?role|access[_\s-]?token|refresh[_\s-]?token|private[_\s-]?key|lovable_api_key|firecrawl_api_key|supabase_service)/i;

/** Explicit triggers for searching across ALL permitted pages. */
const GLOBAL_SCOPE_RE =
  /(جميع\s*الصفحات|كل\s*الصفحات|جميع\s*الاقسام|كل\s*الاقسام|كامل\s*النظام|النظام\s*كامل|النظام\s*كله|كامل\s*التطبيق|التطبيق\s*كامل|التطبيق\s*كله|كل\s*التطبيق|كل\s*النظام|كل\s*المعلومات|جميع\s*المعلومات|كل\s*شيء\s*عن|كل\s*شي\s*عن|بحث\s*شامل|في\s*الكل|across\s*all|all\s*pages|all\s*sections|entire\s*(app|system)|whole\s*(app|system)|everything\s*about|search\s*all)/i;

const SECTION_PATTERNS: { id: Exclude<AssistantSectionId, "global">; score: number; re: RegExp }[] = [
  {
    id: "users",
    score: 12,
    re: /(مستخدمين|المستخدمين|المستخدم|مستخدم|صلاحيات|الصلاحيات|ادوار|الدور|مشرف|ادمن|مدير\s*النظام|حسابات|الحسابات|\busers?\b|\broles?\b|\bpermissions?\b|\badmin\b)/i,
  },
  {
    id: "auto_images",
    score: 11,
    re: /(اقتراح\s*صور|اقتراحات\s*الصور|اقتراح\s*صوره|صور\s*ناقصه|بدون\s*صور|بدون\s*صوره|بلا\s*صور|مواد\s*بدون\s*صوره|ما\s*لها\s*صوره|هل\s*(?:له|لها|فيه|في)\s*صوره|توليد\s*صور|auto[\s-]?images?|image\s*suggestions?|missing\s*images?|without\s*images?)/i,
  },
  {
    id: "visual_search",
    score: 11,
    re: /(البحث\s*الذكي\s*بالصوره|بحث\s*بالصوره|بالصور|بالصوره|سجل\s*البحث\s*بالصوره|كاميرا|تطابق\s*الصور|\bocr\b|visual\s*search|image\s*search)/i,
  },
  {
    id: "notifications",
    score: 11,
    re: /(اشعارات|الاشعارات|اشعار|تنبيهات|التنبيهات|تنبيه|غير\s*مقروء|مقروءه|نفاد\s*الكميات|اشعارات\s*نفاد|هل\s*(?:في|فيه|يوجد|له|لها|عليه|عليها)\s*(?:اشعار|تنبيه)|\bnotifications?\b|\balerts?\b|\bunread\b)/i,
  },
  {
    id: "movements",
    score: 11,
    re: /(ارشيف\s*الحركه|الارشيف|ارشيفه|ارشيفها|مؤرشفه|مؤرشف|حركات\s*مؤرشفه|سجل\s*التغييرات|قبل\s*وبعد|الكميه\s*السابقه|الكميه\s*الجديده|\bmovement\s*archive\b|\bstock[_\s-]?movements?\b|\bmovements\b|\barchive\b)/i,
  },
  {
    id: "history",
    score: 11,
    re: /(\bhistory\b|هيستوري|هستوري|حركه\s*الاصناف|سجل\s*حركه|سجل\s*الحركه|عمليات\s*الصرف|عمليات\s*الاضافه|تاريخ\s*الحركه|تاريخ\s*الصرف|اخر\s*حركه|اخر\s*صرف|حركته|حركتها|حركاته|حركاتها|حركات|الحركات|هل\s*(?:في|فيه|يوجد|له|لها)\s*حركه|هل\s*انصرف|هل\s*انضاف|هل\s*تم\s*صرف|مصروف)/i,
  },
  {
    id: "stagnant",
    score: 11,
    re: /(لم\s*تصرف|ما\s*انصرفت|ما\s*صرفت|ما\s*انصرف|هل\s*(?:هو|هي)?\s*راكد|راكده|الراكده|راكد|الركود|خامله|بدون\s*صرف|بلا\s*صرف|\bstagnant\b|\bunissued\b|not\s*issued)/i,
  },
  {
    id: "out_of_stock",
    score: 10,
    re: /(اصناف\s*منتهيه|الاصناف\s*المنتهيه|هل\s*(?:هو|هي)?\s*منتهي|منتهيه|منتهي|نفدت|نفذت|خلصت|خلص|مخلص|كميه\s*صفر|كميتها\s*صفر|نافده|نافد|\bout\s*of\s*stock\b|\bzero\s*qty\b|\bexpired\b)/i,
  },
  {
    id: "local_orders",
    score: 12,
    re: /(طلبات\s*محليه|الطلبات\s*المحليه|بالطلبات\s*المحليه|للطلبات\s*المحليه|طلب\s*محلي|امر\s*شراء|اوامر\s*شراء|طلب\s*شراء|صفحه\s*الطلبات\s*المحليه|\blocal[_\s-]?orders?\b|\bpurchase\s*orders?\b|\bpo\b)/i,
  },
  {
    id: "indents",
    score: 11,
    re: /(اندنتات|الاندنتات|اندنت|الاندنت|انتنت|الانتنت|بالاندنت|بالاندنتات|للاندنت|امداد|الامداد|بالامداد|للامداد|حاله\s*التوريد|توريد\s*جزئي|توريد\s*كامل|مورده\s*جزئيا|مورده\s*بالكامل|مورد\s*جزئيا|تحويلها\s*الي\s*التوريد|تحويل\s*الي\s*التوريد|تم\s*التحويل\s*الي\s*التوريد|المستلمه\s*فعليا|كميه\s*مستلمه|تم\s*توريد|هل\s*(?:في|فيه|يوجد|توجد)\s*طلب|هل\s*(?:في|فيه|يوجد)\s*اندنت|هل\s*طلبنا|طلبتوه|طلبتوها|طلبته|طلبتها|طلبتم|سبق\s*طلب|انطلب|انطلبت|طالبينه|طالبينها|طالبين|مطلوب|مطلوبه|مطلوبين|ضمن\s*الاندنتات|(?:^|\s)(?:له|لها|عليه|عليها|عنده|عندها)\s+طلب(?:ها|ه|ات)?(?:\s|$)|(?:^|\s)(?:و|ف|ل|ب)?(?:ال)?طلب(?:ات|ه|ها|ي|نا|هم)?(?:\s|$)|\bpending\b|\bindents?\b|\bsupplied\b|\bpartial\b)/i,
  },
  {
    id: "materials",
    score: 9,
    re: /(صفحه\s*المواد|قسم\s*المواد|في\s*المواد|المواد|مواد|ماده|الصنف|اصناف|صنف|مخزون|المخزون|قطع\s*غيار|قطعه|موقع\s*التخزين|موقع|المصنعه|المصنع|متوفر|متوفره|غير\s*متوفر|\bmaterials?\b|\binventory\b|\bstock\b|\bpart\b)/i,
  },
];

const STOP_WORDS = new Set([
  "ما", "هو", "هي", "هل", "من", "في", "على", "عن", "الي", "إلي", "او", "و", "مع", "كل", "كم", "اين", "وين", "وش", "ايش",
  "اعرض", "اعطني", "عطني", "ابحث", "بحث", "شوف", "عرض", "قائمه", "تفاصيل", "بالتفاصيل", "معلومات", "معرفه", "اريد", "عايز", "ابي", "ابغي", "جيب", "هات", "شيك", "فحص", "تحقق", "تاكد", "ورني", "وريني", "طلع", "تطلع", "قلي", "قول", "خبرني", "فقط",
  "الخاص", "الخاصه", "ب", "ل", "التي", "الذي", "تم", "تمت", "لي", "عند", "عندنا", "عندكم", "عنده", "عندها", "عندهم", "هذا", "هذه", "تلك", "ذلك",
  "يوجد", "توجد", "فيه", "فيها", "فيهم", "منه", "منها", "معه", "معها", "سبق", "طلبنا", "طلبتوه", "طلبتوها", "طلبته", "طلبتها", "طلبتم", "انطلب", "انطلبت", "طلبوه", "طلبوها", "طالبينه", "طالبينها", "طالبين", "ضمن",
  "لماده", "للماده", "لقطعه", "للقطعه", "لصنف", "للصنف", "الماده", "القطعه", "لهذه", "لهذا",
  "لها", "له", "لهم", "عليه", "عليها", "عليهم", "بها", "به", "عنها", "عنهم", "اي", "أي", "مسجل", "مسجله", "باسم", "كود", "الكود",
  "بخصوص", "حول", "بشان", "تتعلق", "يتعلق", "مرتبط", "مرتبطه", "المرتبط", "المرتبطه", "حاجه", "سعر", "سعره", "سعرها", "السعر", "الاسعار", "اسعار",
  "رقمها", "رقمه", "اسمها", "اسمه", "كودها", "كوده", "وصفها", "وصفه", "حالتها", "حالته", "موقعها", "موقعه", "كميتها", "كميته", "صورتها", "صورته", "مواصفات", "مواصفاته", "مواصفاتها", "حركته", "حركتها", "ارشفه", "تاريخه", "تاريخها",
  "بالمواد", "بالاندنت", "بالاندنتات", "للاندنت", "بالاشعارات", "مطلوب", "مطلوبه", "مطلوبين",
  "تحويل", "تحويلها", "التحويل", "التوريد", "توريدها", "مورده", "مورد",
  "كامل", "جميع", "الصفحات", "صفحات", "الاقسام", "اقسام", "النظام", "نظام", "التطبيق", "تطبيق", "شامل", "المتعلقه", "متعلقه", "شيء", "شي",
  "كله", "الكل", "كلها", "حبه", "موجود", "موجوده", "متواجد", "متواجده", "ظاهر", "ظاهره",
  "show", "find", "search", "list", "get", "what", "where", "which", "who", "how", "all", "for", "the", "and",
  "of", "in", "by", "with", "me", "my", "is", "are", "from", "to", "about", "any", "entire", "whole", "everything", "pages", "sections", "app", "system", "across",
  "المواد", "مواد", "ماده", "الاصناف", "اصناف", "صنف", "المخزون", "مخزون", "متوفر", "متوفره", "غير", "منتهيه", "منتهي",
  "صفر", "خلصت", "خلص", "نفدت", "نفذت", "الاندنتات", "اندنتات", "اندنت", "الاندنت", "انتنت", "الانتنت", "امداد", "الامداد", "بالامداد", "للامداد", "توريد", "جزئي", "جزئيا", "بالكامل",
  "مكتمل", "الطلبات", "طلبات", "الطلب", "طلب", "لطلب", "بطلب", "وطلب", "للطلب", "بالطلب", "طلبي", "طلبك", "طلبه", "طلبها", "طلباتنا", "طلبهم", "المحليه", "محليه", "محلي", "منجزه", "منجز", "الراكده", "راكده", "راكد", "تصرف",
  "انصرفت", "لم", "حركه", "الحركه", "هيستوري", "history", "ارشيف", "الارشيف", "مؤرشفه", "مؤرشف",
  "الاشعارات", "اشعارات", "اشعار", "اشعاره", "اشعارها", "تنبيهات", "تنبيه", "تنبيهه", "تنبيهها", "مقروء", "مقروءه", "اقتراح", "اقتراحات", "صور", "صوره", "الصور",
  "الصوره", "بدون", "بلا", "ناقصه", "المستخدمين", "مستخدمين", "مستخدم", "صلاحيات", "الصلاحيات", "ادوار", "الدور",
  "رقم", "اسم", "موقع", "تخزين", "التخزين", "وصف", "حاله", "كميه", "كميات", "تاريخ", "اخر", "اول", "فتره", "سجل", "نتائج",
  "الشركه", "المصنعه", "مصنعي", "المصنعي", "مطلوبه", "المطلوبه", "مستلمه", "فعليا", "الفعليه", "السابقه", "الجديده",
  "صرف", "اضافه", "تعديل", "مقارنه", "الذكي", "بصوره", "بالصوره", "بالصور", "مركز", "صفحه", "قسم", "قطع", "غيار", "قطعه",
  "حركاته", "حركاتها", "حركات", "الحركات", "ارشيفه", "ارشيفها", "انصرف", "انضاف", "زياده", "نقصان", "نقص", "نافد", "نافده",
  "نفاد", "الكميات", "شراء", "امر", "اوامر", "مشتريات", "po", "pr", "معلق", "معلقه", "بانتظار", "مربوط", "مربوطه", "مرتبطه",
  "materials", "material", "indents", "indent", "code", "local", "orders", "order", "out", "stock", "stagnant", "unissued",
  "movements", "movement", "archive", "notifications", "notification", "users", "user", "roles", "permissions",
  "visual", "image", "images", "suggestions", "missing", "auto", "latest", "last", "zero", "available", "unavailable",
  "partial", "complete", "unread", "read", "done", "pending", "converted", "supply", "item", "items", "date", "period", "year", "month",
  "week", "day", "today", "months", "years", "منذ", "شهر", "شهور", "اشهر", "سنه", "سنوات", "يوم", "ايام", "اسبوع", "اسابيع",
  "اليوم", "امس", "خلال", "الماضي", "الماضيه",
]);

function extractSearchTerm(rawQuery: string): string {
  const quoted = rawQuery.match(/["'«»]([^"'«»]{2,})["'«»]/);
  if (quoted?.[1]) return quoted[1].trim();
  const tokens = rawQuery
    .replace(/[؟?،,!:;()[\]{}.]/g, " ")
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

function extractIndentNumber(rawQuery: string): string | null {
  const m = rawQuery.match(/(?:indent(?:\s*no\.?)?|إندنت|اندنت|الإندنت|الاندنت|انتنت)\s*(?:رقم|no\.?|#|:)?\s*(\d{1,})\b/i);
  if (m?.[1]) return m[1].trim();
  const m2 = rawQuery.match(/(?:رقم)\s*(\d{1,})\b/i);
  if (m2?.[1]) return m2[1].trim();
  return null;
}

function extractPoNumber(rawQuery: string): string | null {
  const m = rawQuery.match(/(?:purchase\s*order|\bpo\b|امر\s*شراء|طلب\s*شراء|طلب\s*محلي)\s*(?:رقم|no\.?|#|:)?\s*([a-z0-9-]{2,})\b/i);
  if (m?.[1] && /\d/.test(m[1])) return m[1].trim();
  return null;
}

function formatIndentDate(dateStr?: string | null): string {
  if (!dateStr) return "—";
  const num = parseFloat(dateStr);
  if (!isNaN(num) && num > 40000 && num < 60000) {
    const d = new Date(new Date(1899, 11, 30).getTime() + num * 86400000);
    return d.toLocaleDateString("en-GB");
  }
  const d = new Date(dateStr);
  return isNaN(d.getTime()) ? dateStr : d.toLocaleDateString("en-GB");
}

function parseDateFilter(rawQuery: string): { since: string | null; year: number | null; label: string | null } {
  const n = normalizeText(rawQuery);
  const exact = rawQuery.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (exact?.[1]) return { since: exact[1], year: Number(exact[1].slice(0, 4)), label: exact[1] };

  const yearMatch = rawQuery.match(/\b(20\d{2})\b/);
  const now = new Date();
  if (/(اليوم|\btoday\b)/.test(n)) {
    return { since: now.toISOString().slice(0, 10), year: null, label: "اليوم" };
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
    return { since: null, year: Number(yearMatch[1]), label: `سنة ${yearMatch[1]}` };
  }
  return { since: null, year: null, label: null };
}

/**
 * Scope resolution priority:
 * 1) Explicit global trigger ("جميع الصفحات", "كامل النظام", "كل المعلومات عن...") -> "global"
 * 2) Explicit non-materials section mentioned -> that section ONLY
 * 3) Default for everything else (including part names/numbers/generic questions) -> "materials"
 */
export function resolveSearchScope(rawQuery: string): AssistantSectionId {
  const n = normalizeText(rawQuery);
  if (GLOBAL_SCOPE_RE.test(n)) return "global";
  let best: { id: Exclude<AssistantSectionId, "global">; score: number } | null = null;
  for (const p of SECTION_PATTERNS) {
    if (p.re.test(n)) {
      if (!best || p.score > best.score) best = { id: p.id, score: p.score };
    }
  }
  return best?.id ?? "materials";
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

function normalizeImages(raw: unknown): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.map(String).filter(Boolean);
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [];
    } catch {
      return [];
    }
  }
  return [];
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

type LoadResult<T> = { rows: T[]; source: "live" | "local" | "none"; total?: number; error?: string };

async function safeTargetedLoad<T>(
  tableName: string,
  remoteLoader: () => Promise<{ rows: T[]; total?: number }>,
  localFilter: (cached: T[]) => T[],
): Promise<LoadResult<T>> {
  if (isOffline()) {
    const cached = await getTable<T>(tableName);
    if (cached) {
      const filtered = localFilter(cached);
      return { rows: filtered, source: "local", total: filtered.length };
    }
    return { rows: [], source: "none", error: "لا يوجد اتصال ولا توجد نسخة محلية محفوظة لهذا القسم" };
  }
  try {
    const res = await remoteLoader();
    return { rows: res.rows, source: "live", total: res.total ?? res.rows.length };
  } catch (err) {
    const cached = await getTable<T>(tableName);
    if (cached) {
      const filtered = localFilter(cached);
      return { rows: filtered, source: "local", total: filtered.length };
    }
    return {
      rows: [],
      source: "none",
      error: err instanceof Error ? err.message : "تعذر قراءة البيانات",
    };
  }
}

/* -------------------- Targeted Supabase Queries (read-only) -------------------- */

function scoreMaterialMatch(m: Material, term: string): number {
  if (!term) return 1;
  const t = normalizeText(term);
  const num = normalizeText(m.material_number || "");
  const mfr = normalizeText(m.manufacturer_number || "");
  const name = normalizeText(m.name || "");
  const desc = normalizeText(m.description || "");
  const loc = normalizeText(m.location || "");
  if (num === t || mfr === t) return 100;
  if (num.startsWith(t) || mfr.startsWith(t)) return 85;
  if (name === t) return 75;
  if (name.includes(t)) return 60;
  if (num.includes(t) || mfr.includes(t)) return 55;
  if (loc.includes(t)) return 40;
  if (desc.includes(t)) return 30;
  return 10;
}

function scoreIndentMatch(i: Indent, term: string, indentNo: string, extraCodeSet: Set<string>): number {
  const safeIndent = indentNo ? normalizeText(indentNo) : "";
  const t = term ? normalizeText(term) : "";
  const no = normalizeText(i.indent_no || "");
  const code = (i.code ?? "").trim();
  const codeNorm = normalizeText(code);
  const name = normalizeText(i.name_of_materials || "");
  const desc = normalizeText(i.description || "");
  const sp = normalizeText(i.sp || "");
  const pr = normalizeText(i.pr || "");
  const note = normalizeText(i.note || "");

  if (safeIndent && no === safeIndent) return 120;
  if (t && (codeNorm === t || no === t)) return 100;
  if (extraCodeSet.size > 0 && code && extraCodeSet.has(code)) return 95;
  if (safeIndent && no.includes(safeIndent)) return 90;
  if (t && (name === t || codeNorm.startsWith(t))) return 80;
  if (t && name.includes(t)) return 70;
  if (t && desc.includes(t)) return 55;
  if (t && matchesTerm([i.name_of_materials, i.description], term)) return 50;
  if (t && (sp === t || pr === t)) return 35;
  if (t && (sp.includes(t) || pr.includes(t))) return 25;
  if (t && note.includes(t)) return 15;
  return t || safeIndent || extraCodeSet.size > 0 ? 0 : 1;
}

async function queryMaterials(
  term: string,
  opts?: { available?: boolean; unavailable?: boolean; zeroOnly?: boolean; hasImages?: boolean; missingImages?: boolean; limit?: number },
): Promise<LoadResult<Material>> {
  const limit = opts?.limit ?? 12;
  const safe = safeFilterTerm(term);
  const rank = (rows: Material[]) =>
    rows.sort((a, b) => {
      const diff = scoreMaterialMatch(b, term) - scoreMaterialMatch(a, term);
      return diff !== 0 ? diff : b.id - a.id;
    });
  const filterLocal = (rows: Material[]) =>
    rank(
      rows
        .map((m) => ({ ...m, images: normalizeImages(m.images) }))
        .filter((m) => {
          if (opts?.zeroOnly && (m.quantity ?? 0) !== 0) return false;
          if (opts?.unavailable && (m.quantity ?? 0) > 0) return false;
          if (opts?.available && (m.quantity ?? 0) <= 0) return false;
          if (opts?.hasImages && !m.images?.length) return false;
          if (opts?.missingImages && m.images?.length) return false;
          return matchesTerm([m.name, m.material_number, m.manufacturer_number, m.description, m.location], term);
        }),
    );

  return safeTargetedLoad(
    "materials",
    async () => {
      const { supabase } = await import("@/lib/department-client");
      let q = supabase
        .from("materials")
        .select("id,name,material_number,location,quantity,manufacturer_number,description,images,created_at,updated_at", {
          count: "exact",
        });
      if (opts?.zeroOnly) q = q.eq("quantity", 0);
      else if (opts?.unavailable) q = q.lte("quantity", 0);
      else if (opts?.available) q = q.gt("quantity", 0);
      if (opts?.missingImages) q = q.or("images.eq.[],images.is.null");
      if (safe) {
        q = q.or(
          `name.ilike.%${safe}%,material_number.ilike.%${safe}%,manufacturer_number.ilike.%${safe}%,description.ilike.%${safe}%,location.ilike.%${safe}%`,
        );
      }
      const fetchCap = opts?.hasImages ? 60 : safe ? Math.max(limit * 3, 40) : limit;
      const { data, error, count } = await q.order("id", { ascending: false }).limit(fetchCap);
      if (error) throw error;
      let rows = (data ?? []).map((m) => ({ ...m, images: normalizeImages(m.images) })) as Material[];
      if (opts?.hasImages) rows = rows.filter((m) => m.images.length > 0);
      rows = rank(rows).slice(0, limit);
      return { rows, total: opts?.hasImages ? rows.length : count ?? rows.length };
    },
    (cached) => filterLocal(cached).slice(0, limit),
  );
}

async function queryMaterialsByNumbers(numbers: string[]): Promise<Map<string, Material>> {
  const unique = Array.from(new Set(numbers.map((n) => n.trim()).filter(Boolean))).slice(0, 50);
  const map = new Map<string, Material>();
  if (!unique.length) return map;
  if (!isOffline()) {
    try {
      const { supabase } = await import("@/lib/department-client");
      const { data, error } = await supabase
        .from("materials")
        .select("id,name,material_number,location,quantity,manufacturer_number,description,images,created_at,updated_at")
        .in("material_number", unique);
      if (!error && data) {
        for (const m of data) {
          map.set(String(m.material_number).trim(), { ...m, images: normalizeImages(m.images) } as Material);
        }
        return map;
      }
    } catch {
      // Fall back to local cache.
    }
  }
  const cached = await getTable<Material>("materials");
  if (cached) {
    const wanted = new Set(unique);
    for (const m of cached) {
      const k = String(m.material_number ?? "").trim();
      if (wanted.has(k)) map.set(k, { ...m, images: normalizeImages(m.images) });
    }
  }
  return map;
}

interface IndentMatInfo {
  qty: number;
  name: string;
  desc: string | null;
  images: string[];
}

async function queryMaterialInfoByNumbers(numbers: string[]): Promise<Map<string, IndentMatInfo>> {
  const unique = Array.from(new Set(numbers.map((n) => n.trim()).filter(Boolean)));
  const map = new Map<string, IndentMatInfo>();
  if (!unique.length) return map;

  const mergeRows = (rows: Material[]) => {
    for (const m of rows) {
      const key = String(m.material_number ?? "").trim();
      if (!key) continue;
      const imgs = normalizeImages(m.images);
      const prev = map.get(key);
      const imgSet = new Set<string>([...(prev?.images ?? []), ...imgs]);
      map.set(key, {
        qty: (prev?.qty ?? 0) + (m.quantity || 0),
        name: m.name || prev?.name || "",
        desc: m.description || prev?.desc || null,
        images: Array.from(imgSet),
      });
    }
  };

  if (!isOffline()) {
    try {
      const { supabase } = await import("@/lib/department-client");
      const CHUNK = 100;
      for (let idx = 0; idx < unique.length; idx += CHUNK) {
        const slice = unique.slice(idx, idx + CHUNK);
        const { data, error } = await supabase
          .from("materials")
          .select("id,name,material_number,quantity,description,images")
          .in("material_number", slice);
        if (error) throw error;
        mergeRows((data ?? []) as Material[]);
      }
      return map;
    } catch {
      // Fall back to local cache.
    }
  }
  const cached = await getTable<Material>("materials");
  if (cached) {
    const wanted = new Set(unique);
    mergeRows(cached.filter((m) => wanted.has(String(m.material_number ?? "").trim())));
  }
  return map;
}

/**
 * Strictly queries the `indents` table (same source as IndentsPage / listIndents)
 * with zero SQL JOINs to prevent duplicated rows. Never touches `local_orders`.
 */
async function queryIndents(
  term: string,
  opts?: {
    limit?: number;
    fetchAll?: boolean;
    indentNo?: string | null;
    statusFilter?: "pending" | "converted" | null;
    extraCodes?: string[];
    strictDirectOnly?: boolean;
  },
): Promise<LoadResult<Indent>> {
  const safe = safeFilterTerm(term);
  const safeIndent = opts?.indentNo ? safeFilterTerm(opts.indentNo) : "";
  const extraCodes = Array.from(new Set((opts?.extraCodes ?? []).map((c) => c.trim()).filter(Boolean))).slice(0, 50);
  const limit = opts?.limit ?? 100;

  const refineByRelevance = (items: Indent[], codeSet: Set<string>): Indent[] => {
    if (!safe && !safeIndent && codeSet.size === 0) {
      return items.sort((a, b) => b.id - a.id);
    }
    const scored = items
      .map((item) => ({ item, score: scoreIndentMatch(item, term, safeIndent, codeSet) }))
      .filter((x) => x.score > 0);
    // Drop incidental note/SP/PR noise whenever direct indent/code/name/description matches exist (or when strictDirectOnly)
    const hasDirect = scored.some((x) => x.score >= 50);
    const cleaned = opts?.strictDirectOnly || hasDirect ? scored.filter((x) => x.score >= 50) : scored;
    return cleaned
      .sort((a, b) => (b.score !== a.score ? b.score - a.score : b.item.id - a.item.id))
      .map((x) => x.item);
  };

  const filterLocal = (cached: Indent[]) => {
    const codeSet = new Set(extraCodes);
    const byId = new Map<number, Indent>();
    for (const raw of cached) {
      const i = { ...raw, images: normalizeImages(raw.images) };
      if (opts?.statusFilter === "pending") {
        const st = normalizeText(i.status || "");
        if (!st.includes("pending") && !st.includes("معلق") && !st.includes("بانتظار")) continue;
      }
      if (opts?.statusFilter === "converted") {
        const st = normalizeText(i.status || "");
        if (!i.supplied && !i.converted_at && !st.includes("تحويل") && !st.includes("توريد")) continue;
      }
      const indentOnly = Boolean(safeIndent && (!term || normalizeText(term) === normalizeText(safeIndent)));
      const matchIndent = safeIndent ? (i.indent_no || "").toLowerCase().includes(safeIndent.toLowerCase()) : false;
      const matchCode = !indentOnly && codeSet.size > 0 && i.code ? codeSet.has(i.code.trim()) : false;
      const matchTerm =
        !indentOnly && term
          ? matchesTerm([i.indent_no, i.code, i.name_of_materials, i.description, i.sp, i.pr, i.status, i.note], term)
          : false;
      if (safeIndent || term || codeSet.size > 0) {
        if (!matchIndent && !matchCode && !matchTerm) continue;
      }
      byId.set(i.id, i);
    }
    return refineByRelevance(Array.from(byId.values()), codeSet);
  };

  return safeTargetedLoad(
    "indents",
    async () => {
      const { supabase } = await import("@/lib/department-client");
      const byId = new Map<number, Indent>();
      const addRows = (data: unknown[] | null) => {
        for (const raw of data ?? []) {
          const row = raw as Indent;
          byId.set(row.id, { ...row, images: normalizeImages(row.images) });
        }
      };

      // Full list mode (e.g. "اعرض جميع الإندنتات" / status filters): paginate cleanly like listIndents()
      if (opts?.fetchAll && !safe && !safeIndent && !extraCodes.length) {
        const pageSize = 1000;
        let from = 0;
        while (true) {
          let q = supabase.from("indents").select("*").order("id", { ascending: false }).range(from, from + pageSize - 1);
          if (opts.statusFilter === "pending") {
            q = q.or("status.ilike.%pending%,status.ilike.%معلق%,status.ilike.%بانتظار%");
          } else if (opts.statusFilter === "converted") {
            q = q.or("supplied.eq.true,converted_at.not.is.null,status.ilike.%تحويل%,status.ilike.%التوريد%");
          }
          const { data, error } = await q;
          if (error) throw error;
          const rows = data ?? [];
          addRows(rows);
          if (rows.length < pageSize) break;
          from += pageSize;
        }
        const rows = Array.from(byId.values()).sort((a, b) => b.id - a.id);
        return { rows, total: rows.length };
      }

      const applyStatus = <T extends { or: (f: string) => T }>(q: T): T => {
        if (opts?.statusFilter === "pending") {
          return q.or("status.ilike.%pending%,status.ilike.%معلق%,status.ilike.%بانتظار%");
        }
        if (opts?.statusFilter === "converted") {
          return q.or("supplied.eq.true,converted_at.not.is.null,status.ilike.%تحويل%,status.ilike.%التوريد%");
        }
        return q;
      };

      // 1) Primary targeted search across indent fields
      if (safeIndent) {
        let q = supabase.from("indents").select("*").ilike("indent_no", `%${safeIndent}%`);
        q = applyStatus(q);
        const { data, error } = await q.order("id", { ascending: false }).limit(limit);
        if (error) throw error;
        addRows(data);
      }
      if (safe && safe !== safeIndent) {
        let q = supabase
          .from("indents")
          .select("*")
          .or(
            `indent_no.ilike.%${safe}%,code.ilike.%${safe}%,name_of_materials.ilike.%${safe}%,description.ilike.%${safe}%,sp.ilike.%${safe}%,pr.ilike.%${safe}%,status.ilike.%${safe}%,note.ilike.%${safe}%`,
          );
        q = applyStatus(q);
        const { data, error } = await q.order("id", { ascending: false }).limit(limit);
        if (error) throw error;
        addRows(data);
      }
      // 2) Secondary exact match on indent.code resolved from materials (no SQL JOIN, zero duplicates)
      if (extraCodes.length > 0 && (!safeIndent || (safe && safe !== safeIndent))) {
        let q = supabase.from("indents").select("*").in("code", extraCodes);
        q = applyStatus(q);
        const { data, error } = await q.order("id", { ascending: false }).limit(limit);
        if (error) throw error;
        addRows(data);
      }
      // 3) No search term at all: apply status/limit directly
      if (!safe && !safeIndent && !extraCodes.length) {
        let q = supabase.from("indents").select("*");
        q = applyStatus(q);
        const { data, error } = await q.order("id", { ascending: false }).limit(limit);
        if (error) throw error;
        addRows(data);
      }

      const rows = refineByRelevance(Array.from(byId.values()), new Set(extraCodes));
      return { rows, total: rows.length };
    },
    filterLocal,
  );
}

function scoreLocalOrderMatch(o: LocalOrderRow, term: string, poNo: string, extraCodeSet: Set<string>): number {
  const safePo = poNo ? normalizeText(poNo) : "";
  const t = term ? normalizeText(term) : "";
  const po = normalizeText(o.purchase_order || "");
  const pr = normalizeText(o.purchase_requisition || "");
  const mat = (o.linked_material_number || o.material || "").trim();
  const matNorm = normalizeText(mat);
  const rawMat = normalizeText(o.material || "");
  const mfr = normalizeText(o.manufacturer_part_no || "");
  const shortText = normalizeText(o.short_text || "");
  const notes = normalizeText(o.notes || "");

  if (safePo && po === safePo) return 120;
  if (t && (po === t || matNorm === t || rawMat === t || mfr === t)) return 100;
  if (extraCodeSet.size > 0 && mat && extraCodeSet.has(mat)) return 95;
  if (extraCodeSet.size > 0 && o.material && extraCodeSet.has(o.material.trim())) return 95;
  if (safePo && po.includes(safePo)) return 90;
  if (t && (pr === t || matNorm.startsWith(t) || po.startsWith(t) || mfr.startsWith(t))) return 80;
  if (t && (shortText === t || shortText.includes(t))) return 70;
  if (t && matchesTerm([o.short_text, o.manufacturer_part_no, o.material, o.linked_material_number], term)) return 55;
  if (t && pr.includes(t)) return 35;
  if (t && notes.includes(t)) return 15;
  return t || safePo || extraCodeSet.size > 0 ? 0 : 1;
}

async function queryLocalOrders(
  term: string,
  dateFilter: { since: string | null; year: number | null },
  opts?: { limit?: number; poNo?: string | null; extraCodes?: string[]; strictDirectOnly?: boolean },
): Promise<LoadResult<LocalOrderRow>> {
  const limit = opts?.limit ?? 20;
  const safe = safeFilterTerm(term);
  const safePo = opts?.poNo ? safeFilterTerm(opts.poNo) : "";
  const extraCodes = Array.from(new Set((opts?.extraCodes ?? []).map((c) => c.trim()).filter(Boolean))).slice(0, 50);

  const refine = (items: LocalOrderRow[], codeSet: Set<string>): LocalOrderRow[] => {
    const sortByDate = (a: LocalOrderRow, b: LocalOrderRow) => {
      const c = (b.release_date ?? "").localeCompare(a.release_date ?? "");
      return c !== 0 ? c : b.id - a.id;
    };
    if (!safe && !safePo && codeSet.size === 0) return items.sort(sortByDate);
    const scored = items
      .map((item) => ({ item, score: scoreLocalOrderMatch(item, term, safePo, codeSet) }))
      .filter((x) => x.score > 0);
    const hasDirect = scored.some((x) => x.score >= 50);
    const cleaned = opts?.strictDirectOnly || hasDirect ? scored.filter((x) => x.score >= 50) : scored;
    return cleaned
      .sort((a, b) => (b.score !== a.score ? b.score - a.score : sortByDate(a.item, b.item)))
      .map((x) => x.item);
  };

  return safeTargetedLoad(
    "local_orders",
    async () => {
      const { supabase } = await import("@/lib/department-client");
      interface LocalOrderQueryBuilder {
        select(cols: string, opts?: { count?: "exact" }): LocalOrderQueryBuilder;
        gte(col: string, val: string): LocalOrderQueryBuilder;
        lte(col: string, val: string): LocalOrderQueryBuilder;
        ilike(col: string, val: string): LocalOrderQueryBuilder;
        in(col: string, vals: string[]): LocalOrderQueryBuilder;
        or(filters: string): LocalOrderQueryBuilder;
        order(col: string, opts: { ascending: boolean }): LocalOrderQueryBuilder;
        limit(n: number): Promise<{ data: unknown; error: Error | null; count: number | null }>;
      }
      const client = supabase as unknown as { from: (t: string) => LocalOrderQueryBuilder };
      const byId = new Map<number, LocalOrderRow>();
      const addRows = (data: unknown) => {
        for (const r of (data as LocalOrderRow[] | null) ?? []) byId.set(r.id, r);
      };
      const applyDates = (q: LocalOrderQueryBuilder) => {
        if (dateFilter.since) q = q.gte("release_date", dateFilter.since);
        if (dateFilter.year && !dateFilter.since) {
          q = q.gte("release_date", `${dateFilter.year}-01-01`).lte("release_date", `${dateFilter.year}-12-31`);
        }
        return q;
      };
      const fetchCap = Math.max(limit * 3, 60);

      if (safePo) {
        const q = applyDates(client.from("local_orders").select("*").ilike("purchase_order", `%${safePo}%`));
        const { data, error } = await q.order("id", { ascending: false }).limit(fetchCap);
        if (error) throw error;
        addRows(data);
      }
      if (safe && safe !== safePo) {
        const q = applyDates(
          client
            .from("local_orders")
            .select("*")
            .or(
              `purchase_order.ilike.%${safe}%,purchase_requisition.ilike.%${safe}%,material.ilike.%${safe}%,linked_material_number.ilike.%${safe}%,short_text.ilike.%${safe}%,manufacturer_part_no.ilike.%${safe}%,notes.ilike.%${safe}%`,
            ),
        );
        const { data, error } = await q.order("id", { ascending: false }).limit(fetchCap);
        if (error) throw error;
        addRows(data);
      }
      if (extraCodes.length > 0 && (!safePo || (safe && safe !== safePo))) {
        const q1 = applyDates(client.from("local_orders").select("*").in("linked_material_number", extraCodes));
        const q2 = applyDates(client.from("local_orders").select("*").in("material", extraCodes));
        const [r1, r2] = await Promise.all([
          q1.order("id", { ascending: false }).limit(fetchCap),
          q2.order("id", { ascending: false }).limit(fetchCap),
        ]);
        if (r1.error) throw r1.error;
        if (r2.error) throw r2.error;
        addRows(r1.data);
        addRows(r2.data);
      }
      if (!safe && !safePo && extraCodes.length === 0) {
        const q = applyDates(client.from("local_orders").select("*"));
        const { data, error } = await q.order("id", { ascending: false }).limit(fetchCap);
        if (error) throw error;
        addRows(data);
      }
      const rows = refine(Array.from(byId.values()), new Set(extraCodes));
      return { rows: rows.slice(0, limit), total: rows.length };
    },
    (cached) => {
      const codeSet = new Set(extraCodes);
      const filtered = cached.filter((o) => {
        if (dateFilter.since && (!o.release_date || o.release_date < dateFilter.since)) return false;
        if (dateFilter.year && (!o.release_date || !o.release_date.startsWith(String(dateFilter.year)))) return false;
        if (!safe && !safePo && codeSet.size === 0) return true;
        const matchPo = safePo ? (o.purchase_order || "").toLowerCase().includes(safePo.toLowerCase()) : false;
        const matchCode =
          codeSet.size > 0 &&
          ((o.linked_material_number && codeSet.has(o.linked_material_number.trim())) ||
            (o.material && codeSet.has(o.material.trim())));
        const matchTerm = term
          ? matchesTerm(
              [o.purchase_order, o.purchase_requisition, o.material, o.linked_material_number, o.short_text, o.manufacturer_part_no, o.notes],
              term,
            )
          : false;
        return matchPo || matchCode || matchTerm;
      });
      return refine(filtered, codeSet).slice(0, limit);
    },
  );
}

async function queryMaterialOrdersByNumbers(numbers: string[]): Promise<Map<string, MaterialOrder>> {
  const unique = Array.from(new Set(numbers.map((n) => n.trim()).filter(Boolean))).slice(0, 50);
  const map = new Map<string, MaterialOrder>();
  if (!unique.length) return map;
  if (!isOffline()) {
    try {
      const { supabase } = await import("@/lib/department-client");
      const { data, error } = await supabase
        .from("material_orders")
        .select("*")
        .in("material_number", unique);
      if (!error && data) {
        for (const o of data as MaterialOrder[]) map.set(o.material_number.trim(), o);
        return map;
      }
    } catch {
      // Fall back to local cache.
    }
  }
  const cached = await getTable<MaterialOrder>("material_orders");
  if (cached) {
    const wanted = new Set(unique);
    for (const o of cached) {
      if (wanted.has(o.material_number.trim())) map.set(o.material_number.trim(), o);
    }
  }
  return map;
}

type StagnantItemMovementRow = {
  id: number;
  material_number: string;
  material_name: string | null;
  posting_date: string;
  quantity: number;
  amount: number | null;
  import_year: number | null;
};

/**
 * Strictly queries `stagnant_items_movements` — the exact table used by `src/routes/_authenticated/stagnant.tsx`.
 * Separate from HISTORY (`stagnant_movements`) and Movement Archive (`stock_movements`).
 */
async function queryStagnantItemsMovements(
  term: string,
  opts?: { extraCodes?: string[]; year?: number | null; limit?: number },
): Promise<LoadResult<StagnantItemMovementRow>> {
  const safe = safeFilterTerm(term);
  const extraCodes = Array.from(new Set((opts?.extraCodes ?? []).map((c) => c.trim()).filter(Boolean))).slice(0, 50);
  const limit = opts?.limit ?? 2000;

  return safeTargetedLoad(
    "stagnant_items_movements",
    async () => {
      const { supabase } = await import("@/lib/department-client");
      const byId = new Map<number, StagnantItemMovementRow>();
      const addRows = (data: unknown[] | null) => {
        for (const r of (data ?? []) as StagnantItemMovementRow[]) byId.set(r.id, r);
      };
      if (safe) {
        let q = supabase
          .from("stagnant_items_movements")
          .select("id,material_number,material_name,posting_date,quantity,amount,import_year")
          .or(`material_number.ilike.%${safe}%,material_name.ilike.%${safe}%`);
        if (opts?.year) q = q.eq("import_year", opts.year);
        const { data, error } = await q.order("posting_date", { ascending: false }).limit(limit);
        if (error) throw error;
        addRows(data);
      }
      if (extraCodes.length > 0) {
        let q = supabase
          .from("stagnant_items_movements")
          .select("id,material_number,material_name,posting_date,quantity,amount,import_year")
          .in("material_number", extraCodes);
        if (opts?.year) q = q.eq("import_year", opts.year);
        const { data, error } = await q.order("posting_date", { ascending: false }).limit(limit);
        if (error) throw error;
        addRows(data);
      }
      if (!safe && extraCodes.length === 0) {
        let q = supabase
          .from("stagnant_items_movements")
          .select("id,material_number,material_name,posting_date,quantity,amount,import_year");
        if (opts?.year) q = q.eq("import_year", opts.year);
        const { data, error } = await q.order("posting_date", { ascending: false }).limit(limit);
        if (error) throw error;
        addRows(data);
      }
      const rows = Array.from(byId.values()).sort((a, b) => (b.posting_date || "").localeCompare(a.posting_date || ""));
      return { rows, total: rows.length };
    },
    (cached) => {
      const codeSet = new Set(extraCodes);
      return cached.filter((h) => {
        if (opts?.year) {
          const y = h.import_year ?? new Date(h.posting_date).getUTCFullYear();
          if (y !== opts.year) return false;
        }
        if (!safe && codeSet.size === 0) return true;
        if (codeSet.size > 0 && codeSet.has(String(h.material_number ?? "").trim())) return true;
        return matchesTerm([h.material_number, h.material_name], term);
      });
    },
  );
}

function scoreMaterialRowMatch(
  materialNumber: string | null | undefined,
  materialName: string | null | undefined,
  extraFields: (string | null | undefined)[],
  term: string,
  extraCodeSet: Set<string>,
): number {
  const t = term ? normalizeText(term) : "";
  const code = (materialNumber ?? "").trim();
  const codeNorm = normalizeText(code);
  const name = normalizeText(materialName || "");

  if (t && codeNorm === t) return 100;
  if (extraCodeSet.size > 0 && code && extraCodeSet.has(code)) return 95;
  if (t && codeNorm.startsWith(t)) return 85;
  if (t && name === t) return 75;
  if (t && name.includes(t)) return 60;
  if (t && codeNorm.includes(t)) return 55;
  if (t && matchesTerm([materialName, materialNumber], term)) return 50;
  if (t && matchesTerm(extraFields, term)) return 20;
  return t || extraCodeSet.size > 0 ? 0 : 1;
}

async function queryHistory(
  term: string,
  dateFilter: { since: string | null; year: number | null },
  opts?: { wantOut?: boolean; wantIn?: boolean; limit?: number; extraCodes?: string[]; strictDirectOnly?: boolean },
): Promise<LoadResult<HistoryMovement>> {
  const limit = opts?.limit ?? 20;
  const safe = safeFilterTerm(term);
  const extraCodes = Array.from(new Set((opts?.extraCodes ?? []).map((c) => c.trim()).filter(Boolean))).slice(0, 50);

  const refine = (items: HistoryMovement[], codeSet: Set<string>): HistoryMovement[] => {
    const byDate = (a: HistoryMovement, b: HistoryMovement) => {
      const c = (b.posting_date || "").localeCompare(a.posting_date || "");
      return c !== 0 ? c : b.id - a.id;
    };
    if (!safe && codeSet.size === 0) return items.sort(byDate);
    const scored = items
      .map((item) => ({
        item,
        score: scoreMaterialRowMatch(item.material_number, item.material_name, [], term, codeSet),
      }))
      .filter((x) => x.score > 0);
    const hasDirect = scored.some((x) => x.score >= 50);
    const cleaned = opts?.strictDirectOnly || hasDirect ? scored.filter((x) => x.score >= 50) : scored;
    return cleaned
      .sort((a, b) => (b.score !== a.score ? b.score - a.score : byDate(a.item, b.item)))
      .map((x) => x.item);
  };

  return safeTargetedLoad(
    "stagnant_movements",
    async () => {
      const { supabase } = await import("@/lib/department-client");
      const byId = new Map<number, HistoryMovement>();
      const addRows = (data: unknown[] | null) => {
        for (const r of (data ?? []) as HistoryMovement[]) byId.set(r.id, r);
      };
      const buildBase = () => {
        let q = supabase
          .from("stagnant_movements")
          .select("id,material_number,material_name,posting_date,quantity,amount");
        if (opts?.wantOut && !opts?.wantIn) q = q.lt("quantity", 0);
        if (opts?.wantIn && !opts?.wantOut) q = q.gt("quantity", 0);
        if (dateFilter.since) q = q.gte("posting_date", dateFilter.since);
        if (dateFilter.year && !dateFilter.since) {
          q = q.gte("posting_date", `${dateFilter.year}-01-01`).lte("posting_date", `${dateFilter.year}-12-31`);
        }
        return q;
      };
      const fetchCap = safe || extraCodes.length ? Math.max(limit * 3, 60) : limit;
      if (safe) {
        const { data, error } = await buildBase()
          .or(`material_number.ilike.%${safe}%,material_name.ilike.%${safe}%`)
          .order("posting_date", { ascending: false })
          .order("id", { ascending: false })
          .limit(fetchCap);
        if (error) throw error;
        addRows(data);
      }
      if (extraCodes.length > 0) {
        const { data, error } = await buildBase()
          .in("material_number", extraCodes)
          .order("posting_date", { ascending: false })
          .order("id", { ascending: false })
          .limit(fetchCap);
        if (error) throw error;
        addRows(data);
      }
      if (!safe && extraCodes.length === 0) {
        const { data, error } = await buildBase()
          .order("posting_date", { ascending: false })
          .order("id", { ascending: false })
          .limit(fetchCap);
        if (error) throw error;
        addRows(data);
      }
      const rows = refine(Array.from(byId.values()), new Set(extraCodes));
      return { rows: rows.slice(0, limit), total: rows.length };
    },
    (cached) => {
      const codeSet = new Set(extraCodes);
      const filtered = cached.filter((h) => {
        if (opts?.wantOut && !opts?.wantIn && h.quantity >= 0) return false;
        if (opts?.wantIn && !opts?.wantOut && h.quantity <= 0) return false;
        if (dateFilter.since && h.posting_date < dateFilter.since) return false;
        if (dateFilter.year && !h.posting_date.startsWith(String(dateFilter.year))) return false;
        if (!safe && codeSet.size === 0) return true;
        if (codeSet.size > 0 && codeSet.has(String(h.material_number ?? "").trim())) return true;
        return matchesTerm([h.material_number, h.material_name], term);
      });
      return refine(filtered, codeSet).slice(0, limit);
    },
  );
}

/** Deduplicate stock_movements identically to `src/routes/_authenticated/movements.tsx`. */
function dedupeStockMovements(rows: StockMovement[]): StockMovement[] {
  const seen = new Set<string>();
  const out: StockMovement[] = [];
  for (const m of rows) {
    const key = `${m.material_number}|${m.created_at}|${m.change}|${m.quantity_before}|${m.quantity_after}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(m);
  }
  return out;
}

async function queryStockMovements(
  term: string,
  dateFilter: { since: string | null; year: number | null },
  opts?: { limit?: number; wantIn?: boolean; wantOut?: boolean; extraCodes?: string[]; strictDirectOnly?: boolean },
): Promise<LoadResult<StockMovement>> {
  const limit = opts?.limit ?? 20;
  const safe = safeFilterTerm(term);
  const extraCodes = Array.from(new Set((opts?.extraCodes ?? []).map((c) => c.trim()).filter(Boolean))).slice(0, 50);

  const refine = (items: StockMovement[], codeSet: Set<string>): StockMovement[] => {
    const deduped = dedupeStockMovements(items);
    const byDate = (a: StockMovement, b: StockMovement) => (b.created_at || "").localeCompare(a.created_at || "");
    if (!safe && codeSet.size === 0) return deduped.sort(byDate);
    const scored = deduped
      .map((item) => ({
        item,
        score: scoreMaterialRowMatch(item.material_number, item.material_name, [item.reason, item.reference], term, codeSet),
      }))
      .filter((x) => x.score > 0);
    const hasDirect = scored.some((x) => x.score >= 50);
    const cleaned = opts?.strictDirectOnly || hasDirect ? scored.filter((x) => x.score >= 50) : scored;
    return cleaned
      .sort((a, b) => (b.score !== a.score ? b.score - a.score : byDate(a.item, b.item)))
      .map((x) => x.item);
  };

  return safeTargetedLoad(
    "stock_movements",
    async () => {
      const { supabase } = await import("@/lib/department-client");
      const byId = new Map<number, StockMovement>();
      const addRows = (data: unknown[] | null) => {
        for (const r of (data ?? []) as StockMovement[]) byId.set(r.id, r);
      };
      const buildBase = () => {
        let q = supabase.from("stock_movements").select("*");
        if (opts?.wantIn && !opts?.wantOut) q = q.gt("change", 0);
        if (opts?.wantOut && !opts?.wantIn) q = q.lt("change", 0);
        if (dateFilter.since) q = q.gte("created_at", `${dateFilter.since}T00:00:00`);
        if (dateFilter.year && !dateFilter.since) {
          q = q.gte("created_at", `${dateFilter.year}-01-01T00:00:00`).lte("created_at", `${dateFilter.year}-12-31T23:59:59`);
        }
        return q;
      };
      const fetchCap = safe || extraCodes.length ? Math.max(limit * 3, 60) : limit;
      if (safe) {
        const { data, error } = await buildBase()
          .or(`material_number.ilike.%${safe}%,material_name.ilike.%${safe}%,reason.ilike.%${safe}%,reference.ilike.%${safe}%`)
          .order("created_at", { ascending: false })
          .limit(fetchCap);
        if (error) throw error;
        addRows(data);
      }
      if (extraCodes.length > 0) {
        const { data, error } = await buildBase()
          .in("material_number", extraCodes)
          .order("created_at", { ascending: false })
          .limit(fetchCap);
        if (error) throw error;
        addRows(data);
      }
      if (!safe && extraCodes.length === 0) {
        const { data, error } = await buildBase()
          .order("created_at", { ascending: false })
          .limit(fetchCap);
        if (error) throw error;
        addRows(data);
      }
      const rows = refine(Array.from(byId.values()), new Set(extraCodes));
      return { rows: rows.slice(0, limit), total: rows.length };
    },
    (cached) => {
      const codeSet = new Set(extraCodes);
      const filtered = cached.filter((m) => {
        if (opts?.wantIn && !opts?.wantOut && m.change <= 0) return false;
        if (opts?.wantOut && !opts?.wantIn && m.change >= 0) return false;
        if (dateFilter.since && m.created_at.slice(0, 10) < dateFilter.since) return false;
        if (dateFilter.year && !m.created_at.startsWith(String(dateFilter.year))) return false;
        if (!safe && codeSet.size === 0) return true;
        if (codeSet.size > 0 && codeSet.has(String(m.material_number ?? "").trim())) return true;
        return matchesTerm([m.material_number, m.material_name, m.reason, m.reference], term);
      });
      return refine(filtered, codeSet).slice(0, limit);
    },
  );
}

async function queryNotifications(
  term: string,
  dateFilter: { since: string | null; year: number | null },
  opts?: { wantOut?: boolean; wantUnread?: boolean; wantRead?: boolean; limit?: number; extraCodes?: string[]; strictDirectOnly?: boolean },
): Promise<LoadResult<AppNotification>> {
  const limit = opts?.limit ?? 20;
  const safe = safeFilterTerm(term);
  const extraCodes = Array.from(new Set((opts?.extraCodes ?? []).map((c) => c.trim()).filter(Boolean))).slice(0, 50);

  const refine = (items: AppNotification[], codeSet: Set<string>): AppNotification[] => {
    const byDate = (a: AppNotification, b: AppNotification) => (b.created_at || "").localeCompare(a.created_at || "");
    if (!safe && codeSet.size === 0) return items.sort(byDate);
    const scored = items
      .map((item) => ({
        item,
        score: scoreMaterialRowMatch(
          item.material_number,
          item.material_name,
          [item.title, item.body, item.actor],
          term,
          codeSet,
        ),
      }))
      .filter((x) => x.score > 0);
    const hasDirect = scored.some((x) => x.score >= 50);
    const cleaned = opts?.strictDirectOnly || hasDirect ? scored.filter((x) => x.score >= 50) : scored;
    return cleaned
      .sort((a, b) => (b.score !== a.score ? b.score - a.score : byDate(a.item, b.item)))
      .map((x) => x.item);
  };

  return safeTargetedLoad(
    "notifications",
    async () => {
      const { supabase } = await import("@/lib/department-client");
      const byId = new Map<number, AppNotification>();
      const addRows = (data: unknown[] | null) => {
        for (const r of (data ?? []) as AppNotification[]) byId.set(r.id, r);
      };
      const buildBase = () => {
        let q = supabase.from("notifications").select("*");
        if (opts?.wantOut) q = q.eq("type", "out_of_stock");
        if (opts?.wantUnread) q = q.eq("read", false);
        if (opts?.wantRead) q = q.eq("read", true);
        if (dateFilter.since) q = q.gte("created_at", `${dateFilter.since}T00:00:00`);
        if (dateFilter.year && !dateFilter.since) {
          q = q.gte("created_at", `${dateFilter.year}-01-01T00:00:00`).lte("created_at", `${dateFilter.year}-12-31T23:59:59`);
        }
        return q;
      };
      const fetchCap = safe || extraCodes.length ? Math.max(limit * 3, 60) : limit;
      if (safe) {
        const { data, error } = await buildBase()
          .or(`title.ilike.%${safe}%,body.ilike.%${safe}%,material_number.ilike.%${safe}%,material_name.ilike.%${safe}%,actor.ilike.%${safe}%`)
          .order("created_at", { ascending: false })
          .limit(fetchCap);
        if (error) throw error;
        addRows(data);
      }
      if (extraCodes.length > 0) {
        const { data, error } = await buildBase()
          .in("material_number", extraCodes)
          .order("created_at", { ascending: false })
          .limit(fetchCap);
        if (error) throw error;
        addRows(data);
      }
      if (!safe && extraCodes.length === 0) {
        const { data, error } = await buildBase()
          .order("created_at", { ascending: false })
          .limit(fetchCap);
        if (error) throw error;
        addRows(data);
      }
      const rows = refine(Array.from(byId.values()), new Set(extraCodes));
      return { rows: rows.slice(0, limit), total: rows.length };
    },
    (cached) => {
      const codeSet = new Set(extraCodes);
      const filtered = cached.filter((n) => {
        if (opts?.wantOut && n.type !== "out_of_stock") return false;
        if (opts?.wantUnread && n.read) return false;
        if (opts?.wantRead && !n.read) return false;
        if (dateFilter.since && n.created_at.slice(0, 10) < dateFilter.since) return false;
        if (dateFilter.year && !n.created_at.startsWith(String(dateFilter.year))) return false;
        if (!safe && codeSet.size === 0) return true;
        if (codeSet.size > 0 && n.material_number && codeSet.has(n.material_number.trim())) return true;
        return matchesTerm([n.title, n.body, n.material_number, n.material_name, n.actor], term);
      });
      return refine(filtered, codeSet).slice(0, limit);
    },
  );
}

/* -------------------- Card Formatters -------------------- */

function materialCard(m: Material, showPrices?: boolean, priceMap?: Map<string, number>): AssistantResultCard {
  const urls = Array.from(new Set((m.images ?? []).filter(Boolean).map((k) => imageUrl(k))));
  const firstImg = urls[0] ?? null;
  const fields: AssistantCardField[] = [
    { label: "رقم المادة", value: m.material_number, mono: true },
    { label: "الكمية المتوفرة", value: String(m.quantity ?? 0) },
    { label: "الرقم المصنعي", value: m.manufacturer_number || "—", mono: true },
    { label: "موقع التخزين", value: m.location || "—" },
    { label: "الوصف", value: m.description || "—" },
  ];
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
    images: urls,
    fields,
    to: "/",
    search: { q: m.material_number },
  };
}

function computeIndentSupply(i: Indent, matInfo: Map<string, IndentMatInfo>) {
  const code = (i.code ?? "").trim();
  const mat = code ? matInfo.get(code) : undefined;
  const current = code ? (mat?.qty ?? (i.supplied ? (i.actual_qty ?? 0) : 0)) : 0;
  const baseline = i.baseline_qty ?? current;
  const liveSupplied = Math.max(0, current - baseline);
  const suppliedQty = i.supplied ? (i.supplied_qty ?? liveSupplied) : liveSupplied;
  const requested = i.quantity_no || 0;
  return { mat, current, baseline, suppliedQty, requested };
}

function indentCard(i: Indent, matInfo: Map<string, IndentMatInfo>): AssistantResultCard {
  const { mat, current, suppliedQty, requested } = computeIndentSupply(i, matInfo);
  const isConverted = Boolean(i.converted_at || (i.status && i.status.includes("التحويل")));
  const mergedImages = Array.from(new Set<string>([...(i.images || []), ...(mat?.images || [])]));
  const imageUrls = Array.from(new Set(mergedImages.map((k) => imageUrl(k))));
  const firstImage = imageUrls[0] ?? null;

  let badge: AssistantResultCard["badge"] = { label: i.status || "نشط", tone: "primary" };
  if (isConverted) {
    badge = { label: "تم التحويل إلى التوريد", tone: "primary" };
  } else if (i.supplied || i.supply_status) {
    if (i.supply_status === "complete" || (requested > 0 && suppliedQty === requested)) {
      badge = { label: "توريد كامل", tone: "success" };
    } else if (i.supply_status === "over" || (requested > 0 && suppliedQty > requested)) {
      badge = { label: "توريد زائد", tone: "primary" };
    } else {
      badge = { label: "توريد جزئي", tone: "warning" };
    }
  } else if ((i.status || "").toLowerCase().includes("pending")) {
    badge = { label: i.status || "Pending", tone: "warning" };
  } else if (suppliedQty > 0) {
    badge = { label: suppliedQty >= requested && requested > 0 ? "وصول كامل (بانتظار التأكيد)" : "وصول جزئي", tone: "warning" };
  }

  const statusLabel = i.status
    ? isConverted && i.supply_status
      ? `${i.status} (${i.supply_status === "complete" ? "مكتمل" : i.supply_status === "over" ? "توريد زائد" : "توريد جزئي"})`
      : i.status
    : i.supplied
    ? "تم التحويل إلى التوريد"
    : "نشط";

  return {
    id: `ind-${i.id}`,
    section: "indents",
    sectionLabel: SECTION_META.indents.labelAr,
    title: `INDENT ${i.indent_no || i.id}`,
    subtitle: mat?.name || i.name_of_materials || i.code || undefined,
    badge,
    image: firstImage,
    images: imageUrls,
    fields: [
      { label: "رقم الإندنت (INDENT)", value: i.indent_no || String(i.id), mono: true },
      { label: "CODE", value: i.code || "—", mono: true },
      { label: "اسم المادة", value: mat?.name || i.name_of_materials || "—" },
      { label: "التاريخ", value: formatIndentDate(i.ordered_date) },
      { label: "الحالة", value: statusLabel },
      { label: "الكمية المطلوبة", value: String(requested) },
      { label: "الكمية الفعلية الآن", value: i.code ? String(current) : "—" },
      { label: "الكمية المورّدة", value: String(suppliedQty) },
      { label: "الوصف", value: i.description || mat?.desc || "—" },
      ...(imageUrls.length > 0 ? [{ label: "الصور", value: `${imageUrls.length} صورة` }] : []),
      ...(i.sp ? [{ label: "SP", value: i.sp, mono: true }] : []),
      ...(i.pr ? [{ label: "PR", value: i.pr, mono: true }] : []),
      ...(i.supply_note || i.note ? [{ label: "ملاحظة", value: (i.supply_note || i.note || "").slice(0, 140) }] : []),
    ],
    to: "/indents",
  };
}

function localOrderCard(o: LocalOrderRow, byNumber: Map<string, Material>): AssistantResultCard {
  const linked = byNumber.get((o.linked_material_number || o.material || "").trim());
  const urls = Array.from(new Set((linked?.images ?? []).filter(Boolean).map((k) => imageUrl(k))));
  return {
    id: `lo-${o.id}`,
    section: "local_orders",
    sectionLabel: SECTION_META.local_orders.labelAr,
    title: o.purchase_order ? `PO ${o.purchase_order}` : `طلب محلي #${o.id}`,
    subtitle: linked?.name || o.short_text || o.material || undefined,
    badge: linked
      ? { label: "مرتبط بمادة", tone: "success" }
      : { label: "غير مرتبط", tone: "warning" },
    image: urls[0] ?? null,
    images: urls,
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

function notificationCard(n: AppNotification, matImages: Map<string, string[]>): AssistantResultCard {
  const tone = n.type === "out_of_stock" ? "danger" : n.type === "decrease" ? "warning" : "success";
  const urls = matImages.get(n.material_number) ?? [];
  return {
    id: `notif-${n.id}`,
    section: "notifications",
    sectionLabel: SECTION_META.notifications.labelAr,
    title: n.title,
    subtitle: `${n.material_name || n.material_number} • ${n.read ? "مقروء" : "غير مقروء"}`,
    badge: { label: TYPE_LABEL[n.type], tone },
    image: urls[0] ?? null,
    images: urls,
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
    text: `عذراً، لا تملك صلاحية الوصول إلى صفحة «${meta.labelAr}» (${PERMISSION_LABELS[meta.permission]}).`,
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

/* -------------------- Conversation Context Helpers -------------------- */

function contextQueryTarget(ctx?: AssistantConversationContext | null): string {
  if (!ctx) return "";
  return (ctx.materialNumber || ctx.lastTerm || ctx.materialName || "").trim();
}

function formatContextLabel(ctx?: AssistantConversationContext | null): string | undefined {
  if (!ctx) return undefined;
  const code = ctx.materialNumber?.trim();
  const name = ctx.materialName?.trim();
  if (code && name && normalizeText(code) !== normalizeText(name)) return `${code} (${name})`;
  return code || ctx.lastTerm?.trim() || name || undefined;
}

const BROAD_LIST_RE =
  /(جميع|كل\s*(?:ال|اصناف|مواد|طلبات|حركات|اشعارات|اندنتات|مستخدمين)|قائمه|اخر\s*(?:حركات|اشعارات|طلبات|اندنتات)|احدث|\ball\b|\blatest\b)/i;

const INDENT_FOLLOW_UP_RE =
  /(هل\s*(?:في|فيه|يوجد|توجد)|في\s*(?:طلب|اندنت|الامداد)|فيه\s*(?:طلب|اندنت)|له\s*طلب|لها\s*طلب|عليه\s*طلب|عليها\s*طلب|عنده\s*طلب|عندها\s*طلب|طلبنا|طلبتوه|طلبتوها|طلبته|طلبتها|طلبتم|انطلب|انطلبت|طالبين|مطلوب|مطلوبه|سبق\s*طلب|القطعه|الماده|الصنف|هذا|هذه)/i;

const LOCAL_ORDER_FOLLOW_UP_RE =
  /(هل\s*(?:في|فيه|يوجد|توجد)|في\s*طلب\s*محلي|فيه\s*طلب\s*محلي|له\s*طلب|لها\s*طلب|عليه\s*طلب|عليها\s*طلب|القطعه|الماده|الصنف|هذا|هذه)/i;

const NOTIFICATION_FOLLOW_UP_RE =
  /(هل\s*(?:في|فيه|يوجد|توجد|له|لها|عليه|عليها)|في\s*(?:اشعار|تنبيه)|فيه\s*(?:اشعار|تنبيه)|اشعاره|اشعارها|تنبيهه|تنبيهها|القطعه|الماده|الصنف|هذا|هذه)/i;

const MATERIAL_FOLLOW_UP_RE =
  /(موقع|موقعه|موقعها|كميه|كميته|كميتها|صوره|صورته|صورتها|وصف|وصفه|وصفها|سعر|سعره|سعرها|مواصفات|مواصفاته|مصنعي|رقمه|رقمها|اسمه|اسمها|متوفر|متوفره|موجود|موجوده|وين|كم|تفاصيل|حالته|حالتها)/i;

const ITEM_STATE_FOLLOW_UP_RE =
  /(هل\s*(?:هو|هي|في|فيه|يوجد|له|لها|انصرف|انضاف|منتهي|راكد|بدون\s*صوره|مع\s*صوره)|حركته|حركتها|حركاته|حركاتها|ارشيفه|ارشيفها|صورته|صورتها|ما\s*انصرف|لم\s*يصرف|القطعه|الماده|الصنف|هذا|هذه)/i;

function isFollowUpForSection(
  scope: AssistantSectionId,
  norm: string,
  hasContext: boolean,
  opts?: { hasStatusFilter?: boolean; wantAll?: boolean; hasDateFilter?: boolean },
): boolean {
  if (!hasContext) return false;
  if (opts?.wantAll) return false;
  if (scope === "global") return true;
  if (scope === "indents") {
    if (BROAD_LIST_RE.test(norm)) return false;
    if (opts?.hasStatusFilter && !INDENT_FOLLOW_UP_RE.test(norm)) return false;
    return true;
  }
  if (scope === "local_orders") {
    if (BROAD_LIST_RE.test(norm)) return false;
    if (opts?.hasStatusFilter && !LOCAL_ORDER_FOLLOW_UP_RE.test(norm)) return false;
    if (opts?.hasDateFilter && !LOCAL_ORDER_FOLLOW_UP_RE.test(norm)) return false;
    return true;
  }
  if (scope === "notifications") {
    if (BROAD_LIST_RE.test(norm)) return false;
    if (opts?.hasStatusFilter && !NOTIFICATION_FOLLOW_UP_RE.test(norm)) return false;
    if (opts?.hasDateFilter && !NOTIFICATION_FOLLOW_UP_RE.test(norm)) return false;
    return true;
  }
  if (scope === "materials") {
    if (BROAD_LIST_RE.test(norm)) return false;
    return MATERIAL_FOLLOW_UP_RE.test(norm);
  }
  if (scope === "out_of_stock" || scope === "stagnant" || scope === "auto_images") {
    if (BROAD_LIST_RE.test(norm)) return false;
    return ITEM_STATE_FOLLOW_UP_RE.test(norm);
  }
  if (BROAD_LIST_RE.test(norm)) return false;
  if (opts?.hasDateFilter && scope !== "history" && scope !== "movements") return false;
  return true;
}

async function resolveExtraCodes(term: string, auth: AssistantAuthContext): Promise<string[]> {
  if (!term || !auth.can("materials_view")) return [];
  const matMatches = await queryMaterials(term, { limit: 20 });
  return matMatches.rows.map((m) => String(m.material_number ?? "").trim()).filter(Boolean);
}

function contextFromMaterials(
  rows: Material[],
  fallbackTerm: string,
  lastSection: AssistantSectionId,
): AssistantConversationContext {
  const uniqueCodes = Array.from(new Set(rows.map((m) => String(m.material_number ?? "").trim()).filter(Boolean)));
  if (rows.length === 1 && uniqueCodes.length === 1) {
    return {
      materialNumber: uniqueCodes[0],
      materialName: rows[0].name || null,
      lastTerm: fallbackTerm || uniqueCodes[0],
      lastSection,
    };
  }
  const exact = rows.find(
    (m) => fallbackTerm && normalizeText(String(m.material_number ?? "")) === normalizeText(fallbackTerm),
  );
  if (exact) {
    return {
      materialNumber: String(exact.material_number).trim(),
      materialName: exact.name || null,
      lastTerm: fallbackTerm,
      lastSection,
    };
  }
  if (uniqueCodes.length === 1) {
    return {
      materialNumber: uniqueCodes[0],
      materialName: rows[0]?.name || null,
      lastTerm: fallbackTerm || uniqueCodes[0],
      lastSection,
    };
  }
  return {
    materialNumber: null,
    materialName: null,
    lastTerm: fallbackTerm || null,
    lastSection,
  };
}

function contextFromIndents(
  rows: Indent[],
  matInfo: Map<string, IndentMatInfo>,
  fallbackTerm: string,
  indentNo: string | null,
  prevContext?: AssistantConversationContext | null,
  reusedContext?: boolean,
): AssistantConversationContext | null {
  if (reusedContext && prevContext) {
    return { ...prevContext, lastSection: "indents" };
  }
  const uniqueCodes = Array.from(new Set(rows.map((i) => (i.code ?? "").trim()).filter(Boolean)));
  const uniqueIndents = Array.from(new Set(rows.map((i) => (i.indent_no ?? "").trim()).filter(Boolean)));
  if (uniqueCodes.length === 1) {
    const code = uniqueCodes[0];
    const info = matInfo.get(code);
    return {
      materialNumber: code,
      materialName: info?.name || rows[0]?.name_of_materials || null,
      lastTerm: fallbackTerm || code,
      indentNo: uniqueIndents.length === 1 ? uniqueIndents[0] : indentNo,
      lastSection: "indents",
    };
  }
  if (fallbackTerm) {
    return {
      materialNumber: null,
      materialName: null,
      lastTerm: fallbackTerm,
      indentNo: uniqueIndents.length === 1 ? uniqueIndents[0] : indentNo,
      lastSection: "indents",
    };
  }
  return prevContext ?? null;
}

/* -------------------- Main Entry Point -------------------- */

export async function runAssistantQuery(
  rawQuery: string,
  auth: AssistantAuthContext,
  context?: AssistantConversationContext | null,
): Promise<AssistantResponse> {
  const query = rawQuery.trim();
  if (!query) {
    return {
      section: "materials",
      sectionLabel: SECTION_META.materials.labelAr,
      source: "none",
      text: "اكتب اسم مادة أو رقمها للبحث في صفحة «المواد»، أو حدد اسماً لصفحة معينة، أو اطلب البحث في كامل التطبيق.",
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
      text: "المساعد الذكي مخصص للقراءة والاستعلام فقط، ولا ينفذ أي عمليات إضافة أو تعديل أو حذف أو تغيير صلاحيات.",
      cards: [],
    };
  }

  const scope = resolveSearchScope(query);
  const rawTerm = extractSearchTerm(query);
  const dateFilter = parseDateFilter(query);
  const activeTarget = contextQueryTarget(context);
  const hasContext = Boolean(activeTarget);

  /* ---- DEFAULT / EXPLICIT MATERIALS ---- */
  if (scope === "materials") {
    if (!auth.can("materials_view")) return permissionDeniedResponse("materials");
    const wantAvailable =
      /(متوفره|متوفر|موجوده|موجود|\bavailable\b|\bin\s*stock\b)/.test(norm) && !/غير\s*متوفر/.test(norm);
    const wantUnavailable = /(غير\s*متوفر|صفر|نافد|\bunavailable\b)/.test(norm);
    const wantAllMats = /(جميع\s*المواد|كل\s*المواد|قائمه\s*المواد|\ball\s*materials?\b)/.test(norm);
    const reusedContext =
      !rawTerm &&
      !wantAllMats &&
      isFollowUpForSection("materials", norm, hasContext, { wantAll: wantAllMats });
    const term = rawTerm || (reusedContext ? activeTarget : "");
    const contextApplied = reusedContext ? formatContextLabel(context) : undefined;
    if (!term && !wantAvailable && !wantUnavailable && !wantAllMats) {
      return {
        section: "materials",
        sectionLabel: SECTION_META.materials.labelAr,
        source: "none",
        text: "المصدر: صفحة «المواد» — اكتب اسم المادة أو رقمها أو الرقم المصنعي لأعرض لك تفاصيلها بدقة دون نتائج غير مطلوبة.",
        cards: [],
      };
    }
    const matRes = await queryMaterials(term, {
      available: reusedContext ? false : wantAvailable,
      unavailable: reusedContext ? false : wantUnavailable,
      limit: 12,
    });
    if (matRes.source === "none") {
      return {
        section: "materials",
        sectionLabel: SECTION_META.materials.labelAr,
        source: "none",
        text: matRes.error || "لا توجد بيانات مواد متاحة حالياً.",
        cards: [],
      };
    }
    if (!matRes.rows.length) {
      const target = term || query;
      return {
        section: "materials",
        sectionLabel: SECTION_META.materials.labelAr,
        source: matRes.source,
        totalMatches: 0,
        contextApplied,
        nextContext: term
          ? {
              materialNumber: reusedContext ? context?.materialNumber ?? null : null,
              materialName: reusedContext ? context?.materialName ?? null : null,
              lastTerm: term,
              lastSection: "materials",
            }
          : context ?? null,
        text: `لم يتم العثور على نتيجة لـ «${target}» في صفحة «المواد». هل تريد البحث في كامل التطبيق؟`,
        offerGlobalQuery: `ابحث في كامل التطبيق عن ${target}`,
        cards: [],
      };
    }
    const showPrices = canViewMaterialPrices(auth.can);
    const priceMap = await tryLoadPriceMap(auth, matRes.rows);
    const total = matRes.total ?? matRes.rows.length;
    return {
      section: "materials",
      sectionLabel: SECTION_META.materials.labelAr,
      source: matRes.source,
      totalMatches: total,
      contextApplied,
      nextContext: term ? contextFromMaterials(matRes.rows, term, "materials") : context ?? null,
      text: `المصدر: صفحة «المواد» — تم العثور على ${total} مادة مطابقة${!reusedContext && wantAvailable ? " (متوفرة)" : !reusedContext && wantUnavailable ? " (غير متوفرة)" : ""}${term ? ` لـ «${term}»` : ""}.${total > matRes.rows.length ? ` يتم عرض أول ${matRes.rows.length} نتائج.` : ""}`,
      notes: showPrices ? undefined : ["الأسعار مخفية لأنها تتطلب صلاحية عرض أسعار الأصناف."],
      cards: matRes.rows.map((m) => materialCard(m, showPrices, priceMap)),
    };
  }

  /* ---- VISUAL SEARCH ---- */
  if (scope === "visual_search") {
    if (!auth.can("visual_search_view")) return permissionDeniedResponse("visual_search");
    const reusedContext = !rawTerm && isFollowUpForSection("visual_search", norm, hasContext);
    const term = rawTerm || (reusedContext ? activeTarget : "");
    const contextApplied = reusedContext ? formatContextLabel(context) : undefined;
    const notes = [
      "التطبيق لا يحفظ سجل استعلامات البحث بالصور (الصورة المرفوعة ونتائجها تُعرض مؤقتاً في الصفحة فقط).",
    ];
    if (!term) {
      return {
        section: "visual_search",
        sectionLabel: SECTION_META.visual_search.labelAr,
        source: "none",
        text: "المصدر: صفحة «البحث الذكي بالصورة» — لا يوجد سجل محفوظ لعمليات البحث السابقة بالصور في قاعدة البيانات. يمكنك فتح الصفحة لرفع صورة جديدة أو كتابة اسم المادة أو رقمها.",
        notes,
        cards: [],
      };
    }
    const matRes = await queryMaterials(term, { limit: 10 });
    return {
      section: "visual_search",
      sectionLabel: SECTION_META.visual_search.labelAr,
      source: matRes.source,
      totalMatches: matRes.total ?? matRes.rows.length,
      contextApplied,
      nextContext: reusedContext ? context ?? null : contextFromMaterials(matRes.rows, term, "visual_search"),
      text: matRes.rows.length
        ? `المصدر: صفحة «البحث الذكي بالصورة» (مطابقة نصية من المواد) — تم العثور على ${matRes.rows.length} نتيجة لـ «${term}».`
        : `المصدر: صفحة «البحث الذكي بالصورة» — لا توجد نتائج مطابقة لـ «${term}».`,
      notes,
      cards: matRes.rows.map((m) => materialCard(m)),
    };
  }

  /* ---- INDENTS ONLY (strictly isolated from local_orders) ---- */
  if (scope === "indents") {
    if (!auth.can("indents_view")) return permissionDeniedResponse("indents");
    const indentNo = extractIndentNumber(query);
    const wantPending = /(\bpending\b|معلق|معلقه|بانتظار)/.test(norm);
    const wantConverted =
      /(تحويلها\s*الي\s*التوريد|تحويل\s*الي\s*التوريد|تم\s*التحويل|المحوله|محوله\s*الي\s*التوريد|حولت\s*الي\s*التوريد|\bconverted\b)/.test(
        norm,
      );
    const wantPartial = /(جزئي|جزئيا|\bpartial\b)/.test(norm);
    const wantComplete = /(كامل|بالكامل|مكتمل|\bcomplete\b)/.test(norm);
    const wantAll =
      /(اعرض\s*(?:جميع|كل)\s*الاندنتات|جميع\s*الاندنتات|كل\s*الاندنتات|قائمه\s*الاندنتات|\ball\s*indents?\b)/.test(norm);
    const hasStatusFilter = wantPending || wantConverted || wantPartial || wantComplete;
    const reusedContext =
      !indentNo &&
      !rawTerm &&
      isFollowUpForSection("indents", norm, hasContext, { hasStatusFilter, wantAll });
    const term = rawTerm || (reusedContext ? activeTarget : "");
    const contextApplied = reusedContext ? formatContextLabel(context) : undefined;
    const hasSpecificTarget = Boolean(indentNo || term);

    // Never dump all indents for a vague question like "هل يوجد إندنت لهذه المادة؟" when no context exists
    if (!hasSpecificTarget && !hasStatusFilter && !wantAll) {
      return {
        section: "indents",
        sectionLabel: SECTION_META.indents.labelAr,
        source: "none",
        text: "المصدر: صفحة «الإندنتات» — حدد اسم المادة أو رقم المادة (CODE) أو رقم الإندنت (INDENT) لأبحث لك في سجل الإندنتات.",
        cards: [],
      };
    }

    // Resolve matching material numbers from `materials` so searches by material name/manufacturer No. match `indents.code`
    let extraCodes: string[] = [];
    const indentOnly = Boolean(indentNo && (!term || normalizeText(term) === normalizeText(indentNo)));
    if (term && !indentOnly && auth.can("materials_view")) {
      const matMatches = await queryMaterials(term, { limit: 20 });
      extraCodes = matMatches.rows.map((m) => String(m.material_number ?? "").trim()).filter(Boolean);
    }

    const statusFilter = wantPending ? "pending" : wantConverted ? "converted" : null;
    const indRes = await queryIndents(term, {
      indentNo,
      statusFilter,
      extraCodes,
      strictDirectOnly: reusedContext && !indentNo,
      fetchAll: wantAll || (hasStatusFilter && !hasSpecificTarget),
      limit: 100,
    });

    if (indRes.source === "none") {
      return {
        section: "indents",
        sectionLabel: SECTION_META.indents.labelAr,
        source: "none",
        contextApplied,
        text: indRes.error || "لا توجد بيانات إندنتات متاحة حالياً.",
        cards: [],
      };
    }

    const codes = indRes.rows.map((i) => i.code ?? "").filter(Boolean);
    const matInfo = auth.can("materials_view")
      ? await queryMaterialInfoByNumbers(codes)
      : new Map<string, IndentMatInfo>();

    const filtered = indRes.rows.filter((i) => {
      if (!wantPartial && !wantComplete) return true;
      const { suppliedQty, requested } = computeIndentSupply(i, matInfo);
      const isComplete = i.supply_status === "complete" || (requested > 0 && suppliedQty >= requested && suppliedQty > 0);
      const isPartial = i.supply_status === "partial" || (suppliedQty > 0 && requested > 0 && suppliedQty < requested);
      return wantPartial ? isPartial : isComplete;
    });

    const nextContext = contextFromIndents(filtered, matInfo, term, indentNo, context, reusedContext);

    if (!filtered.length) {
      const emptyMsg = indentNo
        ? `لا يوجد إندنت برقم ${indentNo} مسجل في صفحة الإندنتات.`
        : hasStatusFilter && !hasSpecificTarget
        ? `لا توجد إندنتات مطابقة للحالة المطلوبة (${wantPending ? "Pending" : wantConverted ? "تم التحويل إلى التوريد" : wantPartial ? "توريد جزئي" : "توريد كامل"}) في صفحة الإندنتات.`
        : reusedContext && term
        ? `لا يوجد إندنت مسجل لهذه المادة في صفحة الإندنتات (تم البحث عن «${term}» حسب سياق المحادثة).`
        : "لا يوجد إندنت مسجل لهذه المادة في صفحة الإندنتات.";
      return {
        section: "indents",
        sectionLabel: SECTION_META.indents.labelAr,
        source: indRes.source,
        totalMatches: 0,
        contextApplied,
        nextContext,
        text: emptyMsg,
        cards: [],
      };
    }

    const maxDisplay = wantAll && !hasSpecificTarget ? 50 : 100;
    const shown = filtered.slice(0, maxDisplay);
    return {
      section: "indents",
      sectionLabel: SECTION_META.indents.labelAr,
      source: indRes.source,
      totalMatches: filtered.length,
      contextApplied,
      nextContext,
      text: `المصدر: صفحة «الإندنتات» — تم العثور على ${filtered.length} إندنت${indentNo ? ` لرقم ${indentNo}` : wantPending && !term ? " بحالة Pending" : wantConverted && !term ? " تم تحويله إلى التوريد" : term ? ` لـ «${term}»${reusedContext ? " (حسب سياق المحادثة)" : ""}` : ""}${wantPending && term ? " بحالة Pending" : wantConverted && term ? " تم تحويله إلى التوريد" : ""}.${filtered.length > shown.length ? ` يتم عرض أحدث ${shown.length} سجل.` : ""}`,
      notes: auth.can("materials_view")
        ? undefined
        : ["تم حساب الكمية الفعلية والمورّدة من سجل الإندنتات فقط لعدم توفر صلاحية عرض المواد."],
      cards: shown.map((i) => indentCard(i, matInfo)),
    };
  }

  /* ---- LOCAL ORDERS ONLY ---- */
  if (scope === "local_orders") {
    if (!auth.can("local_orders_view")) return permissionDeniedResponse("local_orders");
    const poNo = extractPoNumber(query);
    const wantLinked = /(مرتبط|مربوط|\blinked\b)/.test(norm) && !/غير\s*مرتبط/.test(norm);
    const wantUnlinked = /(غير\s*مرتبط|غير\s*مربوط|\bunlinked\b)/.test(norm);
    const wantAll =
      /(اعرض\s*(?:جميع|كل)\s*الطلبات\s*المحليه|جميع\s*الطلبات\s*المحليه|كل\s*الطلبات\s*المحليه|قائمه\s*الطلبات\s*المحليه|اخر\s*الطلبات\s*المحليه|\ball\s*local\s*orders?\b)/.test(norm);
    const hasStatusFilter = wantLinked || wantUnlinked;
    const hasDateFilter = Boolean(dateFilter.since || dateFilter.year);
    const reusedContext =
      !poNo &&
      !rawTerm &&
      isFollowUpForSection("local_orders", norm, hasContext, { hasStatusFilter, wantAll, hasDateFilter });
    const term = rawTerm || (reusedContext ? activeTarget : "");
    const contextApplied = reusedContext ? formatContextLabel(context) : undefined;
    const hasSpecificTarget = Boolean(poNo || term);

    if (!hasSpecificTarget && !hasStatusFilter && !hasDateFilter && !wantAll) {
      return {
        section: "local_orders",
        sectionLabel: SECTION_META.local_orders.labelAr,
        source: "none",
        text: "المصدر: صفحة «الطلبات المحلية» — حدد اسم المادة أو رقم المادة أو رقم أمر الشراء (PO) لأبحث لك في الطلبات المحلية.",
        cards: [],
      };
    }

    const poOnly = Boolean(poNo && (!term || normalizeText(term) === normalizeText(poNo)));
    const extraCodes = !poOnly ? await resolveExtraCodes(term, auth) : [];
    const loRes = await queryLocalOrders(term, dateFilter, {
      limit: wantAll && !hasSpecificTarget ? 20 : 40,
      poNo,
      extraCodes,
      strictDirectOnly: reusedContext && !poNo,
    });
    if (loRes.source === "none") {
      return {
        section: "local_orders",
        sectionLabel: SECTION_META.local_orders.labelAr,
        source: "none",
        contextApplied,
        text: loRes.error || "لا توجد بيانات طلبات محلية متاحة حالياً.",
        cards: [],
      };
    }
    const nums = loRes.rows.map((o) => o.linked_material_number || o.material || "").filter(Boolean);
    const byNumber = auth.can("materials_view") ? await queryMaterialsByNumbers(nums) : new Map<string, Material>();
    const filtered = loRes.rows.filter((o) => {
      const m = byNumber.get((o.linked_material_number || o.material || "").trim());
      if (wantLinked && !m) return false;
      if (wantUnlinked && m) return false;
      return true;
    });
    const nextContext: AssistantConversationContext | null = reusedContext
      ? context ? { ...context, lastSection: "local_orders" } : null
      : term
      ? {
          materialNumber: (() => {
            const codes = Array.from(
              new Set(filtered.map((o) => (o.linked_material_number || o.material || "").trim()).filter(Boolean)),
            );
            return codes.length === 1 ? codes[0] : null;
          })(),
          materialName: filtered.length === 1 ? (filtered[0].short_text || null) : null,
          lastTerm: term,
          lastSection: "local_orders",
        }
      : context ?? null;
    return {
      section: "local_orders",
      sectionLabel: SECTION_META.local_orders.labelAr,
      source: loRes.source,
      totalMatches: filtered.length,
      contextApplied,
      nextContext,
      text: filtered.length
        ? `المصدر: صفحة «الطلبات المحلية» — تم العثور على ${filtered.length} طلب محلي مطابق${poNo ? ` لرقم ${poNo}` : term ? ` لـ «${term}»${reusedContext ? " (حسب سياق المحادثة)" : ""}` : ""}${dateFilter.label ? ` (${dateFilter.label})` : ""}.`
        : reusedContext && term
        ? `المصدر: صفحة «الطلبات المحلية» — لا يوجد طلب محلي مسجل لهذه المادة (تم البحث عن «${term}» حسب سياق المحادثة).`
        : `المصدر: صفحة «الطلبات المحلية» — لم يتم العثور على طلبات محلية مطابقة${poNo ? ` لرقم ${poNo}` : term ? ` لـ «${term}»` : ""}.`,
      notes: [
        "ملاحظة: جدول الطلبات المحلية (local_orders) لا يحتوي على حقل حالة إنجاز (منجز/غير منجز)؛ الحالة المسجلة هي ربط الطلب بالمادة والملاحظات فقط.",
      ],
      cards: filtered.slice(0, 12).map((o) => localOrderCard(o, byNumber)),
    };
  }

  /* ---- OUT OF STOCK ONLY ---- */
  if (scope === "out_of_stock") {
    if (!auth.can("expired_items_view")) return permissionDeniedResponse("out_of_stock");
    const wantAll = /(جميع|كل)\s*(?:ال)?اصناف\s*(?:ال)?منتهيه|قائمه\s*الاصناف\s*المنتهيه|\ball\s*out\s*of\s*stock\b/.test(norm);
    const reusedContext = !rawTerm && isFollowUpForSection("out_of_stock", norm, hasContext, { wantAll });
    const term = rawTerm || (reusedContext ? activeTarget : "");
    const contextApplied = reusedContext ? formatContextLabel(context) : undefined;
    const matRes = await queryMaterials(term, { zeroOnly: true, limit: 12 });
    if (matRes.source === "none") {
      return {
        section: "out_of_stock",
        sectionLabel: SECTION_META.out_of_stock.labelAr,
        source: "none",
        contextApplied,
        text: matRes.error || "لا توجد بيانات مواد لحساب الأصناف المنتهية.",
        cards: [],
      };
    }
    const orderStatus = await queryMaterialOrdersByNumbers(matRes.rows.map((m) => m.material_number));
    const total = matRes.total ?? matRes.rows.length;
    const cards = matRes.rows.map((m) => {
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
      section: "out_of_stock",
      sectionLabel: SECTION_META.out_of_stock.labelAr,
      source: matRes.source,
      totalMatches: total,
      contextApplied,
      nextContext: reusedContext
        ? context ? { ...context, lastSection: "out_of_stock" } : null
        : term
        ? contextFromMaterials(matRes.rows, term, "out_of_stock")
        : context ?? null,
      text: total
        ? `المصدر: صفحة «أصناف منتهية» — يوجد ${total} صنف كميته صفر${term ? ` مطابق لـ «${term}»${reusedContext ? " (حسب سياق المحادثة)" : ""}` : ""}.`
        : reusedContext && term
        ? `المصدر: صفحة «أصناف منتهية» — هذا الصنف ليس ضمن الأصناف المنتهية حالياً (تم التحقق من «${term}» حسب سياق المحادثة).`
        : `المصدر: صفحة «أصناف منتهية» — لا توجد أصناف منتهية مطابقة${term ? ` لـ «${term}»` : ""}.`,
      cards,
    };
  }

  /* ---- STAGNANT / UNISSUED ONLY (strictly queries stagnant_items_movements like stagnant.tsx) ---- */
  if (scope === "stagnant") {
    if (!auth.can("unissued_items_view")) return permissionDeniedResponse("stagnant");
    const wantAll = /(جميع|كل)\s*(?:ال)?اصناف\s*(?:التي\s*لم\s*تصرف|الراكده)|\ball\s*stagnant\b/.test(norm);
    const reusedContext = !rawTerm && isFollowUpForSection("stagnant", norm, hasContext, { wantAll });
    const term = rawTerm || (reusedContext ? activeTarget : "");
    const contextApplied = reusedContext ? formatContextLabel(context) : undefined;
    const extraCodes = await resolveExtraCodes(term, auth);
    const stagRes = await queryStagnantItemsMovements(term, {
      extraCodes,
      year: dateFilter.year,
      limit: 2000,
    });
    if (stagRes.source === "none") {
      return {
        section: "stagnant",
        sectionLabel: SECTION_META.stagnant.labelAr,
        source: "none",
        contextApplied,
        text: stagRes.error || "لا توجد سجلات في صفحة «الأصناف التي لم تُصرف» حالياً.",
        cards: [],
      };
    }

    // Aggregate per material_number + year exactly like `src/routes/_authenticated/stagnant.tsx`
    type StagAgg = {
      code: string;
      name: string;
      year: number;
      suppliedQty: number;
      withdrawnQty: number;
      remainingQty: number;
      lastIn: string | null;
      lastOut: string | null;
      bucket: "year" | "6m" | "3m" | "active";
    };
    const byMatYear = new Map<string, StagAgg>();
    const now = new Date();
    for (const h of stagRes.rows) {
      const code = String(h.material_number ?? "").trim();
      if (!code) continue;
      const year = h.import_year ?? new Date(h.posting_date).getUTCFullYear();
      const key = `${code}|${year}`;
      const cur = byMatYear.get(key) ?? {
        code,
        name: h.material_name || code,
        year,
        suppliedQty: 0,
        withdrawnQty: 0,
        remainingQty: 0,
        lastIn: null,
        lastOut: null,
        bucket: "active",
      };
      const q = Number(h.quantity);
      if (q > 0) {
        cur.suppliedQty += q;
        if (!cur.lastIn || h.posting_date > cur.lastIn) cur.lastIn = h.posting_date;
      } else if (q < 0) {
        cur.withdrawnQty += Math.abs(q);
        if (!cur.lastOut || h.posting_date > cur.lastOut) cur.lastOut = h.posting_date;
      }
      if ((!cur.name || cur.name === code) && h.material_name) cur.name = h.material_name;
      byMatYear.set(key, cur);
    }

    const list: StagAgg[] = [];
    for (const r of byMatYear.values()) {
      if (r.suppliedQty <= 0) continue;
      r.remainingQty = r.suppliedQty - r.withdrawnQty;
      if (r.remainingQty <= 0) continue;
      const endOfYear = new Date(r.year + 1, 0, 1);
      const refDate = endOfYear > now ? now : endOfYear;
      const d90 = new Date(refDate.getTime() - 90 * 86400000);
      const d180 = new Date(refDate.getTime() - 180 * 86400000);
      const d365 = new Date(refDate.getTime() - 365 * 86400000);
      const ref = r.lastIn ? new Date(r.lastIn) : null;
      if (ref) {
        if (ref < d365) r.bucket = "year";
        else if (ref < d180) r.bucket = "6m";
        else if (ref < d90) r.bucket = "3m";
        else r.bucket = "active";
      }
      if (dateFilter.since && r.lastOut && r.lastOut >= dateFilter.since) continue;
      if (!dateFilter.since && !term && r.bucket === "active") continue;
      list.push(r);
    }
    list.sort((a, b) => (b.year !== a.year ? b.year - a.year : (a.lastOut ?? "").localeCompare(b.lastOut ?? "")));

    const bucketLabel: Record<StagAgg["bucket"], { label: string; tone: "danger" | "warning" | "primary" | "success" }> = {
      year: { label: "أكثر من سنة", tone: "danger" },
      "6m": { label: "أكثر من 6 أشهر", tone: "warning" },
      "3m": { label: "أكثر من 3 أشهر", tone: "primary" },
      active: { label: "نشط", tone: "success" },
    };

    const nextContext: AssistantConversationContext | null = reusedContext
      ? context ? { ...context, lastSection: "stagnant" } : null
      : term
      ? {
          materialNumber: list.length === 1 ? list[0].code : null,
          materialName: list.length === 1 ? list[0].name : null,
          lastTerm: term,
          lastSection: "stagnant",
        }
      : context ?? null;

    return {
      section: "stagnant",
      sectionLabel: SECTION_META.stagnant.labelAr,
      source: stagRes.source,
      totalMatches: list.length,
      contextApplied,
      nextContext,
      text: list.length
        ? `المصدر: صفحة «الأصناف التي لم تُصرف» — تم العثور على ${list.length} سجل مطابق${term ? ` لـ «${term}»${reusedContext ? " (حسب سياق المحادثة)" : ""}` : ""}${dateFilter.label ? ` (${dateFilter.label})` : ""}.`
        : reusedContext && term
        ? `المصدر: صفحة «الأصناف التي لم تُصرف» — هذا الصنف غير مسجل ضمن الأصناف الراكدة/المتبقية (تم البحث عن «${term}» حسب سياق المحادثة).`
        : `المصدر: صفحة «الأصناف التي لم تُصرف» — لا توجد أصناف مطابقة${term ? ` لـ «${term}»` : ""}${dateFilter.label ? ` (${dateFilter.label})` : ""}.`,
      cards: list.slice(0, 12).map((r) => ({
        id: `stag-${r.code}-${r.year}`,
        section: "stagnant",
        sectionLabel: SECTION_META.stagnant.labelAr,
        title: r.name,
        subtitle: `${r.code} • ${r.year}`,
        badge: r.withdrawnQty === 0
          ? { label: `لم يُصرف (${bucketLabel[r.bucket].label})`, tone: "danger" }
          : bucketLabel[r.bucket],
        fields: [
          { label: "رقم المادة", value: r.code, mono: true },
          { label: "السنة", value: String(r.year) },
          { label: "الكمية المورّدة", value: String(r.suppliedQty) },
          { label: "الكمية المصروفة", value: String(r.withdrawnQty) },
          { label: "المتبقي", value: String(r.remainingQty) },
          { label: "آخر صرف", value: fmtDate(r.lastOut) },
        ],
        to: "/stagnant",
      })),
    };
  }

  /* ---- HISTORY ONLY (stagnant_movements — separate from stock_movements and stagnant_items_movements) ---- */
  if (scope === "history") {
    if (!auth.can("history_view")) return permissionDeniedResponse("history");
    const wantLatest = /(اخر|احدث|جميع|كل)\s*(?:حركات|سجل|عمليات)|\ball\s*history\b|\blatest\b/.test(norm);
    const wantOut = /(صرف|مسحوب|سحب|منصرف|انصرف|\bissue\b|\bout\b)/.test(norm);
    const wantIn = /(اضافه|توريد|استلام|دخول|انضاف|\bin\b|\breceipt\b)/.test(norm);
    const hasDateFilter = Boolean(dateFilter.since || dateFilter.year);
    const reusedContext = !rawTerm && isFollowUpForSection("history", norm, hasContext, { wantAll: wantLatest });
    const term = rawTerm || (reusedContext ? activeTarget : "");
    const contextApplied = reusedContext ? formatContextLabel(context) : undefined;
    if (!term && !hasDateFilter && !wantLatest && !wantOut && !wantIn) {
      return {
        section: "history",
        sectionLabel: SECTION_META.history.labelAr,
        source: "none",
        text: "المصدر: صفحة «حركة الأصناف HISTORY» — حدد اسم المادة أو رقم المادة أو الفترة الزمنية لأبحث لك في سجل الحركة.",
        cards: [],
      };
    }
    const extraCodes = await resolveExtraCodes(term, auth);
    const histRes = await queryHistory(term, dateFilter, {
      wantOut,
      wantIn,
      limit: 15,
      extraCodes,
      strictDirectOnly: reusedContext,
    });
    if (histRes.source === "none") {
      return {
        section: "history",
        sectionLabel: SECTION_META.history.labelAr,
        source: "none",
        contextApplied,
        text: histRes.error || "لا توجد بيانات حركة في HISTORY حالياً.",
        cards: [],
      };
    }
    const total = histRes.total ?? histRes.rows.length;
    return {
      section: "history",
      sectionLabel: SECTION_META.history.labelAr,
      source: histRes.source,
      totalMatches: total,
      contextApplied,
      nextContext: reusedContext
        ? context ? { ...context, lastSection: "history" } : null
        : term
        ? { materialNumber: null, materialName: null, lastTerm: term, lastSection: "history" }
        : context ?? null,
      text: total
        ? `المصدر: صفحة «حركة الأصناف HISTORY» — تم العثور على ${total} حركة مطابقة${term ? ` لـ «${term}»${reusedContext ? " (حسب سياق المحادثة)" : ""}` : ""}${dateFilter.label ? ` (${dateFilter.label})` : ""}.`
        : reusedContext && term
        ? `المصدر: صفحة «حركة الأصناف HISTORY» — لا توجد حركات مسجلة لهذه المادة (تم البحث عن «${term}» حسب سياق المحادثة).`
        : `المصدر: صفحة «حركة الأصناف HISTORY» — لا توجد حركات مطابقة${term ? ` لـ «${term}»` : ""}.`,
      notes: [
        "جدول HISTORY (stagnant_movements) لا يخزّن الكمية السابقة/الجديدة أو اسم المستخدم المنفذ للحركة؛ الكميات قبل/بعد توجد في صفحة «أرشيف الحركة» فقط.",
      ],
      cards: histRes.rows.slice(0, 12).map(historyCard),
    };
  }

  /* ---- MOVEMENT ARCHIVE ONLY (stock_movements — deduplicated like movements.tsx) ---- */
  if (scope === "movements") {
    if (!auth.can("movement_archive_view")) return permissionDeniedResponse("movements");
    const wantLatest = /(اخر|احدث|جميع|كل)\s*(?:حركات|الارشيف|ارشيف)|\ball\s*movements?\b|\blatest\b/.test(norm);
    const wantIn = /(زياده|اضافه|دخول|\bin\b)/.test(norm);
    const wantOut = /(نقصان|نقص|صرف|سحب|\bout\b)/.test(norm);
    const reusedContext = !rawTerm && isFollowUpForSection("movements", norm, hasContext, { wantAll: wantLatest });
    const term = rawTerm || (reusedContext ? activeTarget : "");
    const contextApplied = reusedContext ? formatContextLabel(context) : undefined;
    const extraCodes = await resolveExtraCodes(term, auth);
    const movRes = await queryStockMovements(term, dateFilter, {
      limit: 15,
      wantIn,
      wantOut,
      extraCodes,
      strictDirectOnly: reusedContext,
    });
    if (movRes.source === "none") {
      return {
        section: "movements",
        sectionLabel: SECTION_META.movements.labelAr,
        source: "none",
        contextApplied,
        text: movRes.error || "لا توجد حركات مؤرشفة متاحة حالياً.",
        cards: [],
      };
    }
    const matMap = auth.can("materials_view")
      ? await queryMaterialsByNumbers(movRes.rows.map((m) => m.material_number))
      : new Map<string, Material>();
    const matNames = new Map<string, string>();
    for (const [k, m] of matMap) matNames.set(k, m.name);
    const total = movRes.total ?? movRes.rows.length;
    return {
      section: "movements",
      sectionLabel: SECTION_META.movements.labelAr,
      source: movRes.source,
      totalMatches: total,
      contextApplied,
      nextContext: reusedContext
        ? context ? { ...context, lastSection: "movements" } : null
        : term
        ? { materialNumber: null, materialName: null, lastTerm: term, lastSection: "movements" }
        : context ?? null,
      text: total
        ? `المصدر: صفحة «أرشيف الحركة» — تم العثور على ${total} حركة مؤرشفة (منفصلة تماماً عن HISTORY)${term ? ` لـ «${term}»${reusedContext ? " (حسب سياق المحادثة)" : ""}` : ""}${dateFilter.label ? ` (${dateFilter.label})` : ""}.`
        : reusedContext && term
        ? `المصدر: صفحة «أرشيف الحركة» — لا توجد حركات مؤرشفة لهذه المادة (تم البحث عن «${term}» حسب سياق المحادثة).`
        : `المصدر: صفحة «أرشيف الحركة» — لا توجد حركات مؤرشفة مطابقة${term ? ` لـ «${term}»` : ""}.`,
      notes: ["سجل أرشيف الحركة (stock_movements) يعرض الكمية قبل وبعد التغيير والسبب والمرجع، ولا يخزّن عموداً منفصلاً للمستخدم المنفذ."],
      cards: movRes.rows.slice(0, 12).map((m) => stockMovementCard(m, matNames)),
    };
  }

  /* ---- NOTIFICATIONS ONLY ---- */
  if (scope === "notifications") {
    if (!auth.can("notifications_view")) return permissionDeniedResponse("notifications");
    const wantOut = /(نفاد|نفذ|منتهي|صفر|out[_\s-]?of[_\s-]?stock)/.test(norm);
    const wantUnread = /(غير\s*مقروء|غير\s*مقروءه|جديده|\bunread\b)/.test(norm);
    const wantRead = /(مقروء|مقروءه|\bread\b)/.test(norm) && !wantUnread;
    const wantAll = /(جميع|كل|اخر|احدث)\s*(?:ال)?(?:اشعارات|تنبيهات)|\ball\s*notifications?\b/.test(norm);
    const hasStatusFilter = wantOut || wantUnread || wantRead;
    const hasDateFilter = Boolean(dateFilter.since || dateFilter.year);
    const reusedContext =
      !rawTerm &&
      isFollowUpForSection("notifications", norm, hasContext, { hasStatusFilter, wantAll, hasDateFilter });
    const term = rawTerm || (reusedContext ? activeTarget : "");
    const contextApplied = reusedContext ? formatContextLabel(context) : undefined;
    const extraCodes = await resolveExtraCodes(term, auth);
    const notifRes = await queryNotifications(term, dateFilter, {
      wantOut,
      wantUnread,
      wantRead,
      limit: 15,
      extraCodes,
      strictDirectOnly: reusedContext,
    });
    if (notifRes.source === "none") {
      return {
        section: "notifications",
        sectionLabel: SECTION_META.notifications.labelAr,
        source: "none",
        contextApplied,
        text: notifRes.error || "لا توجد إشعارات متاحة حالياً.",
        cards: [],
      };
    }
    const matMap = auth.can("materials_view")
      ? await queryMaterialsByNumbers(notifRes.rows.map((n) => n.material_number))
      : new Map<string, Material>();
    const matImages = new Map<string, string[]>();
    for (const [k, m] of matMap) {
      matImages.set(k, Array.from(new Set((m.images ?? []).filter(Boolean).map((img) => imageUrl(img)))));
    }
    const total = notifRes.total ?? notifRes.rows.length;
    return {
      section: "notifications",
      sectionLabel: SECTION_META.notifications.labelAr,
      source: notifRes.source,
      totalMatches: total,
      contextApplied,
      nextContext: reusedContext
        ? context ? { ...context, lastSection: "notifications" } : null
        : term
        ? { materialNumber: null, materialName: null, lastTerm: term, lastSection: "notifications" }
        : context ?? null,
      text: total
        ? `المصدر: صفحة «مركز الإشعارات» — تم العثور على ${total} إشعار${wantOut ? " نفاد" : ""}${wantUnread ? " غير مقروء" : ""}${term ? ` لـ «${term}»${reusedContext ? " (حسب سياق المحادثة)" : ""}` : ""}.`
        : reusedContext && term
        ? `المصدر: صفحة «مركز الإشعارات» — لا توجد إشعارات مسجلة لهذه المادة (تم البحث عن «${term}» حسب سياق المحادثة).`
        : "المصدر: صفحة «مركز الإشعارات» — لا توجد إشعارات مطابقة لطلبك.",
      cards: notifRes.rows.slice(0, 12).map((n) => notificationCard(n, matImages)),
    };
  }

  /* ---- AUTO IMAGES ONLY ---- */
  if (scope === "auto_images") {
    if (!auth.can("image_suggestions_view")) return permissionDeniedResponse("auto_images");
    const wantAll = /(جميع|كل)\s*(?:ال)?(?:اصناف|مواد)\s*(?:بدون|بلا)\s*صور/.test(norm);
    const reusedContext = !rawTerm && isFollowUpForSection("auto_images", norm, hasContext, { wantAll });
    const term = rawTerm || (reusedContext ? activeTarget : "");
    const contextApplied = reusedContext ? formatContextLabel(context) : undefined;
    const wantWithImages = /(لديها\s*صور|تحتوي\s*صور|مع\s*صور|لها\s*صوره|له\s*صوره|مرفقه)/.test(norm);
    const matRes = await queryMaterials(term, {
      hasImages: reusedContext ? false : wantWithImages,
      missingImages: reusedContext ? false : !wantWithImages,
      limit: 12,
    });
    if (matRes.source === "none") {
      return {
        section: "auto_images",
        sectionLabel: SECTION_META.auto_images.labelAr,
        source: "none",
        contextApplied,
        text: matRes.error || "لا توجد بيانات مواد لفحص الصور.",
        cards: [],
      };
    }
    const total = matRes.total ?? matRes.rows.length;
    return {
      section: "auto_images",
      sectionLabel: SECTION_META.auto_images.labelAr,
      source: matRes.source,
      totalMatches: total,
      contextApplied,
      nextContext: reusedContext
        ? context ? { ...context, lastSection: "auto_images" } : null
        : term
        ? contextFromMaterials(matRes.rows, term, "auto_images")
        : context ?? null,
      text: reusedContext && term
        ? matRes.rows.length
          ? `المصدر: صفحة «اقتراح صور للأصناف» — نتيجة فحص صور المادة «${term}» (حسب سياق المحادثة): ${matRes.rows[0].images?.length ? `لديها ${matRes.rows[0].images.length} صورة محفوظة.` : "بدون صور حالياً."}`
          : `المصدر: صفحة «اقتراح صور للأصناف» — لم يتم العثور على المادة «${term}».`
        : wantWithImages
        ? `المصدر: صفحة «اقتراح صور للأصناف» — تم العثور على ${total} مادة لديها صور محفوظة.`
        : `المصدر: صفحة «اقتراح صور للأصناف» — يوجد ${total} صنف بدون صور ومؤهَّل لاقتراح الصور.`,
      notes: [
        "الاقتراحات قيد المراجعة تبقى مؤقتة في الذاكرة ولا تُحفظ في قاعدة البيانات إلا بعد الموافقة عليها وإضافتها للصنف.",
      ],
      cards: matRes.rows.map((m) => {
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

  /* ---- USERS ONLY ---- */
  if (scope === "users") {
    if (!auth.can("users_manage")) return permissionDeniedResponse("users");
    const term = rawTerm;
    if (isOffline()) {
      return {
        section: "users",
        sectionLabel: SECTION_META.users.labelAr,
        source: "none",
        text: "المصدر: صفحة «إدارة المستخدمين» — عرض بيانات المستخدمين يتطلب اتصالاً بالإنترنت.",
        cards: [],
      };
    }
    try {
      const users = (await listAppUsers()) as AppUserRow[];
      const filtered = users.filter((u) =>
        matchesTerm([u.username, u.full_name, u.email, u.department_role, u.is_super_admin ? "super admin" : ""], term),
      );
      return {
        section: "users",
        sectionLabel: SECTION_META.users.labelAr,
        source: "live",
        totalMatches: filtered.length,
        text: filtered.length
          ? `المصدر: صفحة «إدارة المستخدمين» — تم العثور على ${filtered.length} مستخدم ضمن نطاق صلاحياتك (للقراءة فقط).`
          : `المصدر: صفحة «إدارة المستخدمين» — لا يوجد مستخدم مطابق لـ «${term}».`,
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
        section: "users",
        sectionLabel: SECTION_META.users.labelAr,
        source: "none",
        text: err instanceof Error ? `تعذر قراءة قائمة المستخدمين: ${err.message}` : "تعذر قراءة قائمة المستخدمين.",
        cards: [],
      };
    }
  }

  /* ---- EXPLICIT GLOBAL SEARCH (grouped strictly by page, never mixed) ---- */
  const globalReusedContext = !rawTerm && isFollowUpForSection("global", norm, hasContext);
  const searchKey = (rawTerm || (globalReusedContext ? activeTarget : "")).trim();
  const globalContextApplied = globalReusedContext ? formatContextLabel(context) : undefined;
  if (!searchKey && !dateFilter.since && !dateFilter.year) {
    return {
      section: "global",
      sectionLabel: "بحث في كامل التطبيق",
      source: "none",
      text: "حدد اسم المادة أو رقمها أو الكلمة المطلوبة للبحث في كامل التطبيق بدقة دون عرض نتائج غير مطلوبة.",
      cards: [],
    };
  }

  const groups: AssistantSectionGroup[] = [];
  const allSources: ("live" | "local" | "none")[] = [];
  const jobs: Promise<void>[] = [];

  if (auth.can("materials_view")) {
    jobs.push(
      queryMaterials(searchKey, { limit: 6 }).then(async (matRes) => {
        allSources.push(matRes.source);
        if (matRes.rows.length) {
          const showPrices = canViewMaterialPrices(auth.can);
          const priceMap = await tryLoadPriceMap(auth, matRes.rows);
          groups.push({
            section: "materials",
            label: SECTION_META.materials.labelAr,
            total: matRes.total ?? matRes.rows.length,
            source: matRes.source,
            cards: matRes.rows.slice(0, 4).map((m) => materialCard(m, showPrices, priceMap)),
          });
        }
      }),
    );
  }
  if (auth.can("indents_view")) {
    jobs.push(
      queryIndents(searchKey, { strictDirectOnly: true, limit: 10 }).then(async (r) => {
        allSources.push(r.source);
        if (r.rows.length) {
          const matInfo = auth.can("materials_view")
            ? await queryMaterialInfoByNumbers(r.rows.map((i) => i.code ?? "").filter(Boolean))
            : new Map<string, IndentMatInfo>();
          groups.push({
            section: "indents",
            label: SECTION_META.indents.labelAr,
            total: r.total ?? r.rows.length,
            source: r.source,
            cards: r.rows.slice(0, 6).map((i) => indentCard(i, matInfo)),
          });
        }
      }),
    );
  }
  if (auth.can("local_orders_view")) {
    jobs.push(
      queryLocalOrders(searchKey, dateFilter, { limit: 4, strictDirectOnly: true }).then((r) => {
        allSources.push(r.source);
        if (r.rows.length) {
          groups.push({
            section: "local_orders",
            label: SECTION_META.local_orders.labelAr,
            total: r.total ?? r.rows.length,
            source: r.source,
            cards: r.rows.map((o) => localOrderCard(o, new Map())),
          });
        }
      }),
    );
  }
  if (auth.can("expired_items_view")) {
    jobs.push(
      queryMaterials(searchKey, { zeroOnly: true, limit: 3 }).then((r) => {
        allSources.push(r.source);
        if (r.rows.length) {
          groups.push({
            section: "out_of_stock",
            label: SECTION_META.out_of_stock.labelAr,
            total: r.total ?? r.rows.length,
            source: r.source,
            cards: r.rows.map((m) => {
              const c = materialCard(m);
              c.section = "out_of_stock";
              c.sectionLabel = SECTION_META.out_of_stock.labelAr;
              c.to = "/out-of-stock";
              c.search = undefined;
              return c;
            }),
          });
        }
      }),
    );
  }
  if (auth.can("history_view")) {
    jobs.push(
      queryHistory(searchKey, dateFilter, { limit: 3, strictDirectOnly: true }).then((r) => {
        allSources.push(r.source);
        if (r.rows.length) {
          groups.push({
            section: "history",
            label: SECTION_META.history.labelAr,
            total: r.total ?? r.rows.length,
            source: r.source,
            cards: r.rows.map(historyCard),
          });
        }
      }),
    );
  }
  if (auth.can("movement_archive_view")) {
    jobs.push(
      queryStockMovements(searchKey, dateFilter, { limit: 3, strictDirectOnly: true }).then((r) => {
        allSources.push(r.source);
        if (r.rows.length) {
          groups.push({
            section: "movements",
            label: SECTION_META.movements.labelAr,
            total: r.total ?? r.rows.length,
            source: r.source,
            cards: r.rows.map((m) => stockMovementCard(m, new Map())),
          });
        }
      }),
    );
  }
  if (auth.can("notifications_view")) {
    jobs.push(
      queryNotifications(searchKey, dateFilter, { limit: 3, strictDirectOnly: true }).then((r) => {
        allSources.push(r.source);
        if (r.rows.length) {
          groups.push({
            section: "notifications",
            label: SECTION_META.notifications.labelAr,
            total: r.total ?? r.rows.length,
            source: r.source,
            cards: r.rows.map((n) => notificationCard(n, new Map())),
          });
        }
      }),
    );
  }

  await Promise.all(jobs);

  const combinedSource = combineSources(allSources);
  if (combinedSource === "none") {
    return {
      section: "global",
      sectionLabel: "بحث في كامل التطبيق",
      source: "none",
      text: "لا توجد بيانات متاحة حالياً (تحقق من الاتصال بقاعدة البيانات Supabase أو من وجود نسخة محلية في الجهاز).",
      cards: [],
    };
  }

  const orderedSections: Exclude<AssistantSectionId, "global">[] = [
    "materials",
    "indents",
    "local_orders",
    "out_of_stock",
    "history",
    "movements",
    "notifications",
  ];
  groups.sort((a, b) => orderedSections.indexOf(a.section) - orderedSections.indexOf(b.section));
  const totalMatches = groups.reduce((s, g) => s + g.total, 0);

  return {
    section: "global",
    sectionLabel: "بحث في كامل التطبيق",
    source: combinedSource,
    totalMatches,
    contextApplied: globalContextApplied,
    nextContext: globalReusedContext
      ? context ? { ...context, lastSection: "global" } : null
      : searchKey
      ? { materialNumber: null, materialName: null, lastTerm: searchKey, lastSection: "global" }
      : context ?? null,
    text: groups.length
      ? `تم البحث في كامل التطبيق (مقسّماً حسب الصفحة دون خلط النتائج) لـ «${searchKey}»${globalReusedContext ? " (حسب سياق المحادثة)" : ""}: ${groups.map((g) => `${g.label} (${g.total})`).join(" • ")}.`
      : `لم يتم العثور على نتائج مطابقة لـ «${searchKey}» في أي صفحة مصرّح لك بالوصول إليها.`,
    sectionGroups: groups,
    cards: groups.flatMap((g) => g.cards),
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
      label: english ? "Search indents" : "ابحث في الإندنتات",
      query: "ابحث في الإندنتات",
      permission: "indents_view",
    },
    {
      label: english ? "Local orders" : "ابحث في الطلبات المحلية",
      query: "ابحث في الطلبات المحلية",
      permission: "local_orders_view",
    },
    {
      label: english ? "Out-of-stock items" : "الأصناف المنتهية",
      query: "الأصناف المنتهية",
      permission: "expired_items_view",
    },
    {
      label: english ? "Latest HISTORY" : "آخر حركات HISTORY",
      query: "آخر حركات HISTORY",
      permission: "history_view",
    },
    {
      label: english ? "Movement archive" : "ابحث في أرشيف الحركة",
      query: "ابحث في أرشيف الحركة",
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
