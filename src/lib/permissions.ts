/** Central permission catalog — add new keys here and they flow to UI + admin screen. */
export const PERMISSION_KEYS = [
  "materials_view",
  "materials_prices_view",
  "materials_create",
  "materials_edit",
  "materials_delete",
  "indents_view",
  "indents_create",
  "indents_edit",
  "indents_delete",
  "visual_search_view",
  "local_orders_view",
  "expired_items_view",
  "unissued_items_view",
  "history_view",
  "movement_archive_view",
  "notifications_view",
  "image_suggestions_view",
  "bulk_image_upload",
  "excel_export",
  "excel_import",
  "source_update",
  "users_manage",
  "storage_manage",
] as const;

export type PermissionKey = (typeof PERMISSION_KEYS)[number];

export const PERMISSION_LABELS: Record<PermissionKey, string> = {
  materials_view: "عرض المواد",
  materials_prices_view: "عرض أسعار الأصناف",
  materials_create: "إضافة مادة",
  materials_edit: "تعديل مادة",
  materials_delete: "حذف مادة",
  indents_view: "عرض الإندنتات",
  indents_create: "إضافة إندنت",
  indents_edit: "تعديل إندنت",
  indents_delete: "حذف إندنت",
  visual_search_view: "البحث الذكي بالصورة",
  local_orders_view: "الطلبات المحلية",
  expired_items_view: "الأصناف المنتهية",
  unissued_items_view: "الأصناف التي لم تُصرف",
  history_view: "HISTORY حركة الأصناف",
  movement_archive_view: "أرشيف الحركة",
  notifications_view: "مركز الإشعارات",
  image_suggestions_view: "اقتراح صور للأصناف",
  bulk_image_upload: "رفع صور دفعة",
  excel_export: "تنزيل Excel",
  excel_import: "استيراد Excel",
  source_update: "تحديث من المصدر",
  users_manage: "إدارة المستخدمين والصلاحيات",
  storage_manage: "إدارة قسم التخزين",
};

export const PERMISSION_GROUPS: { title: string; keys: PermissionKey[] }[] = [
  { title: "المخزون", keys: ["materials_view", "materials_prices_view", "materials_create", "materials_edit", "materials_delete", "visual_search_view"] },
  { title: "الإندنتات", keys: ["indents_view", "indents_create", "indents_edit", "indents_delete", "local_orders_view"] },
  { title: "الحركة", keys: ["history_view", "movement_archive_view"] },
  { title: "التقارير", keys: ["expired_items_view", "unissued_items_view"] },
  { title: "الإشعارات", keys: ["notifications_view"] },
  { title: "الصور", keys: ["image_suggestions_view", "bulk_image_upload"] },
  { title: "Excel", keys: ["excel_export", "excel_import"] },
  { title: "التحديث", keys: ["source_update"] },
  { title: "الإدارة", keys: ["users_manage", "storage_manage"] },
];

export function isPermissionKey(value: string): value is PermissionKey {
  return (PERMISSION_KEYS as readonly string[]).includes(value);
}
