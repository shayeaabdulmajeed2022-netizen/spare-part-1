import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  Activity,
  BarChart3,
  Bell,
  Building2,
  Check,
  CheckCheck,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  Package,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { AppHeader } from "@/components/parts/AppHeader";
import { PermissionGate } from "@/components/parts/NoAccess";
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
  PERMISSION_GROUPS,
  PERMISSION_KEYS,
  PERMISSION_LABELS,
  type PermissionKey,
} from "@/lib/permissions";
import {
  createAppUser,
  deleteAppUser,
  listAppUsers,
  resetUserPassword,
  setUserPermissions,
} from "@/lib/users.functions";

export const Route = createFileRoute("/_authenticated/users")({
  head: () => ({
    meta: [
      { title: "إدارة المستخدمين والصلاحيات" },
      { name: "description", content: "إنشاء حسابات المستخدمين وتحديد صلاحيات الوصول لكل صفحة ووظيفة." },
      { property: "og:title", content: "إدارة المستخدمين والصلاحيات" },
      { property: "og:description", content: "إنشاء حسابات المستخدمين وتحديد صلاحيات الوصول لكل صفحة ووظيفة." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => (
    <PermissionGate permission="users_manage">
      <UsersPage />
    </PermissionGate>
  ),
});

interface AppUserRow {
  id: string;
  username: string;
  email: string | null;
  full_name: string | null;
  is_super_admin: boolean;
  department_id?: string | null;
  department_role?: "member" | "manager" | string;
  permissions: string[];
}

type RoleFilter = "all" | "super_admin" | "manager" | "member";

const GROUP_META: Record<
  string,
  { icon: React.ComponentType<{ className?: string }>; en: string }
> = {
  "المخزون": { icon: Package, en: "Inventory" },
  "الإندنتات": { icon: FileText, en: "Indents" },
  "الحركة": { icon: Activity, en: "Movements" },
  "التقارير": { icon: BarChart3, en: "Reports" },
  "الإشعارات": { icon: Bell, en: "Notifications" },
  "الصور": { icon: ImageIcon, en: "Images" },
  "Excel": { icon: FileSpreadsheet, en: "Excel" },
  "التحديث": { icon: RefreshCw, en: "Source Sync" },
  "الإدارة": { icon: Settings2, en: "Administration" },
};

const PERMISSION_LABELS_EN: Record<PermissionKey, string> = {
  materials_view: "View materials",
  materials_prices_view: "View item prices",
  materials_create: "Create material",
  materials_edit: "Edit material",
  materials_delete: "Delete material",
  indents_view: "View indents",
  indents_create: "Create indent",
  indents_edit: "Edit indent",
  indents_delete: "Delete indent",
  visual_search_view: "Visual search",
  local_orders_view: "Local orders",
  expired_items_view: "Out of stock items",
  unissued_items_view: "Unissued items",
  history_view: "Item history (HISTORY)",
  movement_archive_view: "Movement archive",
  notifications_view: "Notifications center",
  image_suggestions_view: "Image suggestions",
  bulk_image_upload: "Bulk image upload",
  excel_export: "Export Excel",
  excel_import: "Import Excel",
  source_update: "Update from source",
  users_manage: "Manage users & permissions",
  storage_manage: "Manage storage section",
};

const TOTAL_PERMISSIONS = PERMISSION_KEYS.length;

function setsEqual(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

function getInitials(user: AppUserRow): string {
  const src = (user.full_name || user.username || "U").trim();
  const parts = src.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
  }
  return src.slice(0, 2).toUpperCase();
}

function getRoleKey(u: AppUserRow): Exclude<RoleFilter, "all"> {
  if (u.is_super_admin) return "super_admin";
  if (u.department_role === "manager") return "manager";
  return "member";
}

function UsersPage() {
  const { user: currentUser, profile: currentProfile, department: activeDepartment, departments } = useAuth();

  const fetchUsers = useServerFn(listAppUsers);
  const addUser = useServerFn(createAppUser);
  const savePerms = useServerFn(setUserPermissions);
  const removeUser = useServerFn(deleteAppUser);
  const setPassword = useServerFn(resetUserPassword);

  const [english, setEnglish] = useState(false);
  const [users, setUsers] = useState<AppUserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("all");
  const [deptFilter, setDeptFilter] = useState<string>("all");
  const [permQuery, setPermQuery] = useState("");

  const [edited, setEdited] = useState<Record<string, Set<string>>>({});

  // Create User Dialog state
  const [showAdd, setShowAdd] = useState(false);
  const [draft, setDraft] = useState({
    username: "",
    email: "",
    password: "",
    fullName: "",
    departmentId: "",
    role: "member" as "member" | "manager",
  });
  const [draftPerms, setDraftPerms] = useState<Set<string>>(new Set());
  const [showDraftPwd, setShowDraftPwd] = useState(false);

  // Reset Password Dialog state
  const [passwordTarget, setPasswordTarget] = useState<AppUserRow | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [showNewPwd, setShowNewPwd] = useState(false);

  // Delete User Dialog state
  const [deleteTarget, setDeleteTarget] = useState<AppUserRow | null>(null);

  useEffect(() => {
    const syncLang = () => setEnglish(document.documentElement.lang === "en");
    syncLang();
    window.addEventListener("app-language-change", syncLang);
    return () => window.removeEventListener("app-language-change", syncLang);
  }, []);

  const defaultDeptId = activeDepartment?.id ?? departments[0]?.id ?? "";

  useEffect(() => {
    if (!draft.departmentId && defaultDeptId) {
      setDraft((prev) => ({ ...prev, departmentId: defaultDeptId }));
    }
  }, [defaultDeptId, draft.departmentId]);

  const deptNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of departments) map.set(d.id, d.name);
    return map;
  }, [departments]);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const rows = (await fetchUsers()) as AppUserRow[];
      setUsers(rows);
      setEdited({});
      setSelectedUserId((prev) => {
        if (prev && rows.some((r) => r.id === prev)) return prev;
        return rows[0]?.id ?? null;
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : english ? "Failed to load users" : "تعذر تحميل المستخدمين");
    } finally {
      setLoading(false);
    }
  }, [fetchUsers, english]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const basePermsFor = useCallback((u: AppUserRow) => new Set(u.permissions), []);
  const permsFor = useCallback(
    (u: AppUserRow) => edited[u.id] ?? basePermsFor(u),
    [edited, basePermsFor],
  );

  const isDirty = useCallback(
    (u: AppUserRow) => {
      const e = edited[u.id];
      if (!e) return false;
      return !setsEqual(e, basePermsFor(u));
    },
    [edited, basePermsFor],
  );

  const dirtyCount = useMemo(
    () => users.filter((u) => !u.is_super_admin && isDirty(u)).length,
    [users, isDirty],
  );

  const stats = useMemo(() => {
    let superAdmins = 0;
    let managers = 0;
    for (const u of users) {
      if (u.is_super_admin) superAdmins += 1;
      else if (u.department_role === "manager") managers += 1;
    }
    return { total: users.length, superAdmins, managers, members: users.length - superAdmins - managers };
  }, [users]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== "all" && getRoleKey(u) !== roleFilter) return false;
      if (deptFilter !== "all" && u.department_id !== deptFilter) return false;
      if (!q) return true;
      return (
        u.username.toLowerCase().includes(q) ||
        (u.full_name?.toLowerCase().includes(q) ?? false) ||
        (u.email?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [users, searchQuery, roleFilter, deptFilter]);

  const selectedUser = useMemo(() => {
    return (
      filteredUsers.find((u) => u.id === selectedUserId) ??
      users.find((u) => u.id === selectedUserId) ??
      filteredUsers[0] ??
      null
    );
  }, [filteredUsers, users, selectedUserId]);

  const toggle = (u: AppUserRow, key: PermissionKey) => {
    const next = new Set(permsFor(u));
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setEdited((prev) => ({ ...prev, [u.id]: next }));
  };

  const toggleGroup = (u: AppUserRow, keys: PermissionKey[]) => {
    const next = new Set(permsFor(u));
    const allChecked = keys.every((k) => next.has(k));
    for (const k of keys) {
      if (allChecked) next.delete(k);
      else next.add(k);
    }
    setEdited((prev) => ({ ...prev, [u.id]: next }));
  };

  const setAllForUser = (u: AppUserRow, enable: boolean) => {
    setEdited((prev) => ({
      ...prev,
      [u.id]: enable ? new Set<string>(PERMISSION_KEYS) : new Set<string>(),
    }));
  };

  const revertUser = (u: AppUserRow) => {
    setEdited((prev) => {
      const next = { ...prev };
      delete next[u.id];
      return next;
    });
  };

  const save = async (u: AppUserRow) => {
    setBusy(true);
    try {
      await savePerms({ data: { userId: u.id, permissions: Array.from(permsFor(u)) } });
      toast.success(
        english ? `Permissions saved for ${u.username}` : `تم حفظ صلاحيات ${u.username}`,
      );
      await reload();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : english
          ? "Failed to save permissions"
          : "تعذر حفظ الصلاحيات",
      );
    } finally {
      setBusy(false);
    }
  };

  const openCreateDialog = () => {
    setDraft({
      username: "",
      email: "",
      password: "",
      fullName: "",
      departmentId: defaultDeptId,
      role: "member",
    });
    setDraftPerms(new Set());
    setShowDraftPwd(false);
    setShowAdd(true);
  };

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetDeptId = draft.departmentId || defaultDeptId;
    if (!targetDeptId) {
      toast.error(english ? "Please select a department" : "يرجى اختيار القسم");
      return;
    }
    setBusy(true);
    try {
      await addUser({
        data: {
          username: draft.username.trim(),
          email: draft.email.trim(),
          password: draft.password,
          fullName: draft.fullName.trim(),
          permissions: Array.from(draftPerms),
          departmentId: targetDeptId,
          role: draft.role,
        },
      });
      toast.success(english ? "User created successfully" : "تم إنشاء المستخدم بنجاح");
      setShowAdd(false);
      await reload();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : english
          ? "Failed to create user"
          : "تعذر إنشاء المستخدم",
      );
    } finally {
      setBusy(false);
    }
  };

  const confirmDeleteUser = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await removeUser({ data: { userId: deleteTarget.id } });
      toast.success(english ? "User deleted" : "تم حذف المستخدم");
      setDeleteTarget(null);
      await reload();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : english
          ? "Failed to delete user"
          : "تعذر حذف المستخدم",
      );
    } finally {
      setBusy(false);
    }
  };

  const confirmResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordTarget || newPassword.length < 6) {
      toast.error(
        english
          ? "Password must be at least 6 characters"
          : "يجب أن تكون كلمة المرور 6 أحرف على الأقل",
      );
      return;
    }
    setBusy(true);
    try {
      await setPassword({ data: { userId: passwordTarget.id, password: newPassword } });
      toast.success(english ? "Password updated successfully" : "تم تغيير كلمة المرور بنجاح");
      setPasswordTarget(null);
      setNewPassword("");
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : english
          ? "Failed to update password"
          : "تعذر تغيير كلمة المرور",
      );
    } finally {
      setBusy(false);
    }
  };

  const renderRoleBadge = (u: AppUserRow) => {
    const roleKey = getRoleKey(u);
    if (roleKey === "super_admin") {
      return (
        <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-status-complete/30 bg-status-complete/12 px-2 py-0.5 text-[11px] font-bold text-status-complete">
          <ShieldCheck className="h-3 w-3" />
          <span>{english ? "Super Admin" : "مدير أعلى"}</span>
        </span>
      );
    }
    if (roleKey === "manager") {
      return (
        <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-primary/30 bg-primary/12 px-2 py-0.5 text-[11px] font-bold text-primary">
          <UserCheck className="h-3 w-3" />
          <span>{english ? "Dept. Manager" : "مسؤول قسم"}</span>
        </span>
      );
    }
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
        <span>{english ? "Member" : "عضو"}</span>
      </span>
    );
  };

  return (
    <div className="min-h-screen bg-background text-foreground" dir={english ? "ltr" : "rtl"}>
      <AppHeader
        title="إدارة المستخدمين والصلاحيات"
        subtitle="التحكم في حسابات الفريق ومصفوفة صلاحيات الوصول"
        actions={[
          {
            label: english ? "Refresh" : "تحديث",
            icon: RefreshCw,
            onClick: () => void reload(),
          },
          {
            label: english ? "Add User" : "إضافة مستخدم",
            icon: UserPlus,
            onClick: openCreateDialog,
            highlight: true,
          },
        ]}
      />

      <main className="mx-auto max-w-[1600px] space-y-5 px-4 py-6 sm:px-6 lg:px-8">
        {/* Compact Engineering KPI Strip */}
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-xl border border-border bg-surface p-4 shadow-xs">
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
              <span>{english ? "Total Accounts" : "إجمالي الحسابات"}</span>
              <Users className="h-4 w-4 text-primary" />
            </div>
            <p className="mt-2 font-mono text-2xl font-bold text-foreground" dir="ltr">
              {stats.total}
            </p>
          </div>

          <div className="rounded-xl border border-border bg-surface p-4 shadow-xs">
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
              <span>{english ? "Super Admins" : "المدراء الأعلى"}</span>
              <ShieldCheck className="h-4 w-4 text-status-complete" />
            </div>
            <p className="mt-2 font-mono text-2xl font-bold text-status-complete" dir="ltr">
              {stats.superAdmins}
            </p>
          </div>

          <div className="rounded-xl border border-border bg-surface p-4 shadow-xs">
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
              <span>{english ? "Dept. Managers" : "مسؤولو الأقسام"}</span>
              <UserCheck className="h-4 w-4 text-primary" />
            </div>
            <p className="mt-2 font-mono text-2xl font-bold text-foreground" dir="ltr">
              {stats.managers}
            </p>
          </div>

          <div
            className={`rounded-xl border p-4 shadow-xs transition-colors ${
              dirtyCount > 0
                ? "border-warning/45 bg-warning/10"
                : "border-border bg-surface"
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
              <span>{english ? "Unsaved Changes" : "تعديلات غير محفوظة"}</span>
              <Save className={`h-4 w-4 ${dirtyCount > 0 ? "text-warning" : "text-muted-foreground"}`} />
            </div>
            <p
              className={`mt-2 font-mono text-2xl font-bold ${
                dirtyCount > 0 ? "text-warning" : "text-foreground"
              }`}
              dir="ltr"
            >
              {dirtyCount}
            </p>
          </div>
        </section>

        {/* Toolbar */}
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface p-3.5 shadow-xs">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
            <div className="relative min-w-[210px] flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  english ? "Search name, username, or email..." : "ابحث بالاسم أو المستخدم أو البريد..."
                }
                className="h-9 w-full rounded-lg border border-input bg-background ps-9 pe-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1 rounded-lg border border-border bg-muted/40 p-1">
              {(
                [
                  { key: "all", ar: "الكل", en: "All" },
                  { key: "super_admin", ar: "مدير أعلى", en: "Super Admin" },
                  { key: "manager", ar: "مسؤول قسم", en: "Manager" },
                  { key: "member", ar: "عضو", en: "Member" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setRoleFilter(tab.key)}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                    roleFilter === tab.key
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {english ? tab.en : tab.ar}
                </button>
              ))}
            </div>

            {departments.length > 1 && (
              <div className="flex items-center gap-1.5">
                <Building2 className="h-4 w-4 text-muted-foreground" />
                <select
                  aria-label={english ? "Filter by department" : "تصفية حسب القسم"}
                  value={deptFilter}
                  onChange={(e) => setDeptFilter(e.target.value)}
                  className="h-9 rounded-lg border border-input bg-background px-2.5 text-xs font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  <option value="all">{english ? "All departments" : "كل الأقسام"}</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={loading || busy}
              onClick={() => void reload()}
              className="gap-1.5"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              <span className="hidden sm:inline">{english ? "Refresh" : "تحديث"}</span>
            </Button>
            <Button size="sm" onClick={openCreateDialog} className="gap-1.5">
              <UserPlus className="h-4 w-4" />
              <span>{english ? "Add User" : "إضافة مستخدم"}</span>
            </Button>
          </div>
        </section>

        {/* Master-Detail Workspace */}
        {loading ? (
          <div className="flex min-h-72 flex-col items-center justify-center gap-3 rounded-2xl border border-border bg-surface text-muted-foreground">
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
            <p className="text-sm font-medium">
              {english ? "Loading accounts and permissions..." : "جاري تحميل الحسابات ومصفوفة الصلاحيات..."}
            </p>
          </div>
        ) : users.length === 0 ? (
          <div className="flex min-h-72 flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border bg-surface p-8 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-xl bg-muted text-muted-foreground">
              <Users className="h-6 w-6" />
            </span>
            <p className="text-sm font-bold text-foreground">
              {english ? "No users found" : "لا يوجد مستخدمون حالياً"}
            </p>
            <Button size="sm" onClick={openCreateDialog} className="gap-1.5">
              <UserPlus className="h-4 w-4" />
              <span>{english ? "Create first user" : "إنشاء أول مستخدم"}</span>
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(18.5rem,22.5rem)_minmax(0,1fr)]">
            {/* User Directory Rail */}
            <aside
              aria-label={english ? "Users directory" : "دليل المستخدمين"}
              className="overflow-hidden rounded-2xl border border-border bg-surface shadow-xs lg:sticky lg:top-22"
            >
              <div className="flex items-center justify-between border-b border-border bg-muted/35 px-4 py-3">
                <span className="text-xs font-bold text-foreground">
                  {english ? "Accounts Directory" : "دليل الحسابات"}
                </span>
                <span className="rounded-md border border-border bg-background px-2 py-0.5 font-mono text-[11px] font-bold text-muted-foreground" dir="ltr">
                  {filteredUsers.length} / {users.length}
                </span>
              </div>

              <div className="max-h-[34rem] divide-y divide-border overflow-y-auto lg:max-h-[calc(100dvh-16rem)]">
                {filteredUsers.length === 0 ? (
                  <p className="px-4 py-10 text-center text-xs text-muted-foreground">
                    {english ? "No matching accounts." : "لا توجد حسابات مطابقة للبحث أو الفلتر."}
                  </p>
                ) : (
                  filteredUsers.map((u) => {
                    const active = selectedUser?.id === u.id;
                    const dirty = !u.is_super_admin && isDirty(u);
                    const count = u.is_super_admin ? TOTAL_PERMISSIONS : permsFor(u).size;
                    const pct = Math.round((count / TOTAL_PERMISSIONS) * 100);
                    const deptLabel = u.department_id ? deptNameById.get(u.department_id) : null;

                    return (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => setSelectedUserId(u.id)}
                        className={`relative flex w-full items-start gap-3 px-4 py-3 text-start transition ${
                          active
                            ? "bg-accent/75 text-accent-foreground"
                            : "hover:bg-muted/45 text-foreground"
                        }`}
                      >
                        {active && (
                          <span
                            className="absolute inset-y-2 start-0 w-1 rounded-e-full bg-primary"
                            aria-hidden="true"
                          />
                        )}
                        <span
                          className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl border font-mono text-xs font-bold ${
                            u.is_super_admin
                              ? "border-status-complete/30 bg-status-complete/15 text-status-complete"
                              : active
                              ? "border-primary/40 bg-primary text-primary-foreground"
                              : "border-border bg-muted text-foreground"
                          }`}
                        >
                          {getInitials(u)}
                        </span>

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="truncate text-sm font-bold">
                              {u.full_name?.trim() || u.username}
                            </p>
                            {dirty && (
                              <span
                                className="h-2 w-2 shrink-0 rounded-full bg-warning"
                                title={english ? "Unsaved changes" : "تعديلات غير محفوظة"}
                              />
                            )}
                          </div>
                          <p className="truncate font-mono text-[11px] text-muted-foreground" dir="ltr">
                            {u.email || u.username}
                          </p>
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            {renderRoleBadge(u)}
                            {deptLabel && (
                              <span className="truncate rounded-md border border-border bg-background/80 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                                {deptLabel}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 pt-1">
                            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                              <div
                                className={`h-full rounded-full transition-all ${
                                  u.is_super_admin ? "bg-status-complete" : "bg-primary"
                                }`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <span className="font-mono text-[10px] font-semibold text-muted-foreground" dir="ltr">
                              {count}/{TOTAL_PERMISSIONS}
                            </span>
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </aside>

            {/* Detail Permission Matrix Console */}
            <section className="overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
              {!selectedUser ? (
                <div className="flex min-h-80 flex-col items-center justify-center gap-2 p-8 text-muted-foreground">
                  <ShieldCheck className="h-10 w-10 opacity-35" />
                  <p className="text-sm font-medium">
                    {english ? "Select an account to inspect permissions" : "اختر حساباً من القائمة لعرض وتعديل صلاحياته"}
                  </p>
                </div>
              ) : (
                <>
                  {/* Selected User Header */}
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border bg-muted/20 p-5">
                    <div className="flex min-w-0 items-center gap-3.5">
                      <span
                        className={`grid h-13 w-13 shrink-0 place-items-center rounded-2xl border font-mono text-base font-bold ${
                          selectedUser.is_super_admin
                            ? "border-status-complete/30 bg-status-complete/15 text-status-complete"
                            : "border-primary/30 bg-primary/10 text-primary"
                        }`}
                      >
                        {getInitials(selectedUser)}
                      </span>
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="truncate text-lg font-bold text-foreground">
                            {selectedUser.full_name?.trim() || selectedUser.username}
                          </h2>
                          {renderRoleBadge(selectedUser)}
                          {!selectedUser.is_super_admin && isDirty(selectedUser) && (
                            <span className="rounded-md border border-warning/40 bg-warning/15 px-2 py-0.5 text-[11px] font-bold text-warning">
                              {english ? "Unsaved changes" : "غير محفوظ"}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                          <span className="font-mono" dir="ltr">@{selectedUser.username}</span>
                          {selectedUser.email && (
                            <span className="font-mono" dir="ltr">{selectedUser.email}</span>
                          )}
                          {selectedUser.department_id && deptNameById.get(selectedUser.department_id) && (
                            <span className="inline-flex items-center gap-1">
                              <Building2 className="h-3.5 w-3.5" />
                              {deptNameById.get(selectedUser.department_id)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => {
                          setPasswordTarget(selectedUser);
                          setNewPassword("");
                          setShowNewPwd(false);
                        }}
                        className="gap-1.5"
                      >
                        <KeyRound className="h-4 w-4" />
                        <span>{english ? "Password" : "كلمة المرور"}</span>
                      </Button>

                      {!selectedUser.is_super_admin && (
                        <>
                          {isDirty(selectedUser) && (
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={busy}
                              onClick={() => revertUser(selectedUser)}
                              className="gap-1.5 text-muted-foreground"
                            >
                              <RotateCcw className="h-4 w-4" />
                              <span>{english ? "Revert" : "تراجع"}</span>
                            </Button>
                          )}

                          <Button
                            size="sm"
                            disabled={busy || !isDirty(selectedUser)}
                            onClick={() => void save(selectedUser)}
                            className="gap-1.5"
                          >
                            {busy ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Save className="h-4 w-4" />
                            )}
                            <span>{english ? "Save Permissions" : "حفظ الصلاحيات"}</span>
                          </Button>

                          {selectedUser.id !== currentUser?.id && (
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={busy}
                              onClick={() => setDeleteTarget(selectedUser)}
                              className="gap-1.5 border-destructive/35 text-destructive hover:bg-destructive/10 hover:text-destructive"
                            >
                              <Trash2 className="h-4 w-4" />
                              <span>{english ? "Delete" : "حذف"}</span>
                            </Button>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {/* Body */}
                  {selectedUser.is_super_admin ? (
                    <div className="p-6 sm:p-8">
                      <div className="flex flex-col items-start gap-4 rounded-2xl border border-status-complete/30 bg-status-complete/10 p-6 sm:flex-row sm:items-center">
                        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-status-complete text-success-foreground shadow-sm">
                          <ShieldCheck className="h-6 w-6" />
                        </span>
                        <div className="space-y-1">
                          <h3 className="text-base font-bold text-foreground">
                            {english
                              ? "Unrestricted Super Administrator Access"
                              : "صلاحيات كاملة غير مقيّدة (مدير أعلى)"}
                          </h3>
                          <p className="text-sm text-muted-foreground">
                            {english
                              ? "Super Admin accounts automatically inherit all 23 permissions across every module and cannot be restricted or deleted."
                              : "يمتلك المدير الأعلى جميع الصلاحيات تلقائياً على مستوى النظام والأقسام ولا يمكن تقييدها أو حذف الحساب."}
                          </p>
                        </div>
                      </div>

                      <div className="mt-5 opacity-80">
                        <PermissionMatrix
                          selected={new Set<string>(PERMISSION_KEYS)}
                          baseline={new Set<string>(PERMISSION_KEYS)}
                          disabled
                          english={english}
                          searchQuery=""
                          onToggle={() => {}}
                          onToggleGroup={() => {}}
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-4 p-5">
                      {/* Matrix Controls */}
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-background p-3">
                        <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
                          <Search className="pointer-events-none absolute start-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                          <input
                            type="search"
                            value={permQuery}
                            onChange={(e) => setPermQuery(e.target.value)}
                            placeholder={
                              english ? "Filter permissions..." : "تصفية الصلاحيات بالاسم أو المفتاح..."
                            }
                            className="h-8 w-full rounded-lg border border-input bg-surface ps-8 pe-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                          />
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className="rounded-md border border-border bg-muted px-2.5 py-1 font-mono text-xs font-bold text-foreground"
                            dir="ltr"
                          >
                            {permsFor(selectedUser).size} / {TOTAL_PERMISSIONS}
                          </span>
                          <Button
                            variant="outline"
                            size="sm"
                            type="button"
                            onClick={() => setAllForUser(selectedUser, true)}
                            className="h-8 gap-1 text-xs"
                          >
                            <CheckCheck className="h-3.5 w-3.5 text-primary" />
                            <span>{english ? "Enable All" : "تحديد الكل"}</span>
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            type="button"
                            onClick={() => setAllForUser(selectedUser, false)}
                            className="h-8 gap-1 text-xs"
                          >
                            <X className="h-3.5 w-3.5 text-muted-foreground" />
                            <span>{english ? "Clear All" : "مسح الكل"}</span>
                          </Button>
                        </div>
                      </div>

                      <PermissionMatrix
                        selected={permsFor(selectedUser)}
                        baseline={basePermsFor(selectedUser)}
                        english={english}
                        searchQuery={permQuery}
                        onToggle={(key) => toggle(selectedUser, key)}
                        onToggleGroup={(keys) => toggleGroup(selectedUser, keys)}
                      />

                      {isDirty(selectedUser) && (
                        <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/45 bg-popover/95 px-4 py-3 text-sm shadow-lg backdrop-blur-sm">
                          <div className="flex items-center gap-2 font-semibold text-foreground">
                            <span className="h-2.5 w-2.5 rounded-full bg-warning" />
                            <span>
                              {english
                                ? `Unsaved permission changes for ${selectedUser.username}`
                                : `لديك تعديلات غير محفوظة لصلاحيات ${selectedUser.username}`}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={busy}
                              onClick={() => revertUser(selectedUser)}
                            >
                              {english ? "Discard" : "إلغاء التغييرات"}
                            </Button>
                            <Button
                              size="sm"
                              disabled={busy}
                              onClick={() => void save(selectedUser)}
                              className="gap-1.5"
                            >
                              {busy ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <Save className="h-4 w-4" />
                              )}
                              <span>{english ? "Save Changes" : "حفظ الآن"}</span>
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </section>
          </div>
        )}
      </main>

      {/* Create User Dialog */}
      <Dialog open={showAdd} onOpenChange={(open) => !busy && setShowAdd(open)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl" dir={english ? "ltr" : "rtl"}>
          <DialogHeader className="text-start sm:text-start">
            <DialogTitle className="flex items-center gap-2">
              <UserPlus className="h-5 w-5 text-primary" />
              <span>{english ? "Create New Account" : "إنشاء حساب مستخدم جديد"}</span>
            </DialogTitle>
            <DialogDescription className="text-start">
              {english
                ? "Enter account details, assign a department, and select initial permissions."
                : "أدخل بيانات الحساب، حدد القسم والدور، واختر الصلاحيات الأولية."}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={create} className="space-y-5">
            <div className="grid gap-3.5 sm:grid-cols-2">
              <label className="space-y-1 text-xs font-semibold text-foreground">
                <span>{english ? "Username" : "اسم المستخدم"}</span>
                <input
                  required
                  minLength={2}
                  maxLength={50}
                  value={draft.username}
                  onChange={(e) => setDraft({ ...draft, username: e.target.value })}
                  placeholder={english ? "e.g. ahmed.tech" : "مثال: ahmed.tech"}
                  className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm font-normal text-foreground"
                />
              </label>

              <label className="space-y-1 text-xs font-semibold text-foreground">
                <span>{english ? "Full Name" : "الاسم الكامل"}</span>
                <input
                  required
                  maxLength={120}
                  value={draft.fullName}
                  onChange={(e) => setDraft({ ...draft, fullName: e.target.value })}
                  placeholder={english ? "Full name" : "الاسم الرباعي أو الكامل"}
                  className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm font-normal text-foreground"
                />
              </label>

              <label className="space-y-1 text-xs font-semibold text-foreground">
                <span>{english ? "Email" : "البريد الإلكتروني"}</span>
                <input
                  required
                  type="email"
                  dir="ltr"
                  maxLength={255}
                  value={draft.email}
                  onChange={(e) => setDraft({ ...draft, email: e.target.value })}
                  placeholder="user@company.com"
                  className="h-9 w-full rounded-lg border border-input bg-background px-3 text-start text-sm font-normal text-foreground"
                />
              </label>

              <label className="space-y-1 text-xs font-semibold text-foreground">
                <span>{english ? "Password (min 6 chars)" : "كلمة المرور (6 أحرف على الأقل)"}</span>
                <div className="relative">
                  <input
                    required
                    type={showDraftPwd ? "text" : "password"}
                    dir="ltr"
                    minLength={6}
                    maxLength={128}
                    value={draft.password}
                    onChange={(e) => setDraft({ ...draft, password: e.target.value })}
                    className="h-9 w-full rounded-lg border border-input bg-background ps-3 pe-9 text-start text-sm font-normal text-foreground"
                  />
                  <button
                    type="button"
                    onClick={() => setShowDraftPwd((v) => !v)}
                    aria-label={english ? "Toggle password visibility" : "إظهار أو إخفاء كلمة المرور"}
                    className="absolute end-2 top-1/2 -translate-y-1/2 p-1 text-muted-foreground hover:text-foreground"
                  >
                    {showDraftPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </label>

              <label className="space-y-1 text-xs font-semibold text-foreground">
                <span>{english ? "Department" : "القسم"}</span>
                <select
                  required
                  value={draft.departmentId || defaultDeptId}
                  onChange={(e) => setDraft({ ...draft, departmentId: e.target.value })}
                  className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm font-normal text-foreground"
                >
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-xs font-semibold text-foreground">
                <span>{english ? "Department Role" : "الدور داخل القسم"}</span>
                <select
                  value={draft.role}
                  onChange={(e) => setDraft({ ...draft, role: e.target.value as "member" | "manager" })}
                  disabled={!currentProfile?.is_super_admin}
                  className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm font-normal text-foreground disabled:opacity-60"
                >
                  <option value="member">{english ? "Member" : "عضو"}</option>
                  {currentProfile?.is_super_admin && (
                    <option value="manager">{english ? "Department Manager" : "مسؤول قسم"}</option>
                  )}
                </select>
              </label>
            </div>

            <div className="space-y-2.5 border-t border-border pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-foreground">
                  {english
                    ? `Initial Permissions (${draftPerms.size} / ${TOTAL_PERMISSIONS})`
                    : `الصلاحيات الأولية (${draftPerms.size} / ${TOTAL_PERMISSIONS})`}
                </span>
                <div className="flex gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setDraftPerms(new Set<string>(PERMISSION_KEYS))}
                    className="h-7 text-xs"
                  >
                    {english ? "All" : "الكل"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setDraftPerms(new Set())}
                    className="h-7 text-xs"
                  >
                    {english ? "Clear" : "مسح"}
                  </Button>
                </div>
              </div>

              <PermissionMatrix
                selected={draftPerms}
                baseline={new Set()}
                english={english}
                compact
                searchQuery=""
                onToggle={(key) => {
                  const next = new Set(draftPerms);
                  if (next.has(key)) next.delete(key);
                  else next.add(key);
                  setDraftPerms(next);
                }}
                onToggleGroup={(keys) => {
                  const next = new Set(draftPerms);
                  const all = keys.every((k) => next.has(k));
                  for (const k of keys) {
                    if (all) next.delete(k);
                    else next.add(k);
                  }
                  setDraftPerms(next);
                }}
              />
            </div>

            <DialogFooter className="gap-2 sm:justify-start">
              <Button disabled={busy} type="submit" className="gap-1.5">
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>{english ? "Create User" : "إنشاء المستخدم"}</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setShowAdd(false)}
              >
                {english ? "Cancel" : "إلغاء"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Reset Password Dialog */}
      <Dialog
        open={Boolean(passwordTarget)}
        onOpenChange={(open) => {
          if (!busy && !open) {
            setPasswordTarget(null);
            setNewPassword("");
          }
        }}
      >
        <DialogContent className="sm:max-w-md" dir={english ? "ltr" : "rtl"}>
          <DialogHeader className="text-start sm:text-start">
            <DialogTitle className="flex items-center gap-2">
              <KeyRound className="h-5 w-5 text-primary" />
              <span>{english ? "Reset Password" : "تغيير كلمة المرور"}</span>
            </DialogTitle>
            <DialogDescription className="text-start">
              {english
                ? `Set a new password for ${passwordTarget?.username ?? ""} (minimum 6 characters).`
                : `تعيين كلمة مرور جديدة للحساب ${passwordTarget?.username ?? ""} (6 أحرف على الأقل).`}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={confirmResetPassword} className="space-y-4">
            <div className="relative">
              <input
                required
                type={showNewPwd ? "text" : "password"}
                dir="ltr"
                minLength={6}
                maxLength={128}
                autoFocus
                placeholder={english ? "New password..." : "كلمة المرور الجديدة..."}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="h-10 w-full rounded-lg border border-input bg-background ps-3 pe-10 text-start text-sm text-foreground"
              />
              <button
                type="button"
                onClick={() => setShowNewPwd((v) => !v)}
                aria-label={english ? "Toggle password visibility" : "إظهار أو إخفاء كلمة المرور"}
                className="absolute end-2 top-1/2 -translate-y-1/2 p-1.5 text-muted-foreground hover:text-foreground"
              >
                {showNewPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            <DialogFooter className="gap-2 sm:justify-start">
              <Button type="submit" disabled={busy || newPassword.length < 6} className="gap-1.5">
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>{english ? "Update Password" : "تحديث كلمة المرور"}</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setPasswordTarget(null);
                  setNewPassword("");
                }}
              >
                {english ? "Cancel" : "إلغاء"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete User Confirmation Dialog */}
      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!busy && !open) setDeleteTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md" dir={english ? "ltr" : "rtl"}>
          <DialogHeader className="text-start sm:text-start">
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <ShieldAlert className="h-5 w-5" />
              <span>{english ? "Confirm Account Deletion" : "تأكيد حذف المستخدم"}</span>
            </DialogTitle>
            <DialogDescription className="text-start">
              {english
                ? `Are you sure you want to permanently delete "${deleteTarget?.username ?? ""}" (${deleteTarget?.email ?? ""})? This action cannot be undone.`
                : `هل أنت متأكد من حذف الحساب «${deleteTarget?.username ?? ""}» (${deleteTarget?.email ?? ""}) نهائياً؟ لا يمكن التراجع عن هذا الإجراء.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:justify-start">
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => void confirmDeleteUser()}
              className="gap-1.5"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{english ? "Delete Account" : "تأكيد الحذف"}</span>
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => setDeleteTarget(null)}
            >
              {english ? "Cancel" : "إلغاء"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function PermissionMatrix({
  selected,
  baseline,
  disabled = false,
  compact = false,
  english = false,
  searchQuery,
  onToggle,
  onToggleGroup,
}: {
  selected: Set<string>;
  baseline: Set<string>;
  disabled?: boolean;
  compact?: boolean;
  english?: boolean;
  searchQuery: string;
  onToggle: (key: PermissionKey) => void;
  onToggleGroup: (keys: PermissionKey[]) => void;
}) {
  const q = searchQuery.trim().toLowerCase();

  const visibleGroups = useMemo(() => {
    return PERMISSION_GROUPS.map((group) => {
      const meta = GROUP_META[group.title];
      const titleEn = meta?.en ?? group.title;
      const keys = q
        ? group.keys.filter(
            (key) =>
              key.toLowerCase().includes(q) ||
              PERMISSION_LABELS[key].toLowerCase().includes(q) ||
              PERMISSION_LABELS_EN[key].toLowerCase().includes(q) ||
              group.title.toLowerCase().includes(q) ||
              titleEn.toLowerCase().includes(q),
          )
        : group.keys;
      return { ...group, titleEn, icon: meta?.icon ?? Settings2, keys };
    }).filter((g) => g.keys.length > 0);
  }, [q]);

  if (visibleGroups.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border py-10 text-center text-xs text-muted-foreground">
        {english ? "No matching permissions." : "لا توجد صلاحيات مطابقة للبحث."}
      </div>
    );
  }

  return (
    <div
      className={`grid gap-3.5 ${
        compact ? "sm:grid-cols-2" : "sm:grid-cols-2 xl:grid-cols-3"
      }`}
    >
      {visibleGroups.map((group) => {
        const Icon = group.icon;
        const enabledInGroup = group.keys.filter((k) => selected.has(k)).length;
        const allEnabled = enabledInGroup === group.keys.length;

        return (
          <div
            key={group.title}
            className="flex flex-col overflow-hidden rounded-xl border border-border bg-background transition-colors"
          >
            {/* Group Header */}
            <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/40 px-3.5 py-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-border bg-surface text-primary">
                  <Icon className="h-3.5 w-3.5" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-foreground">
                    {english ? group.titleEn : group.title}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <span
                  className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                    enabledInGroup === 0
                      ? "bg-muted text-muted-foreground"
                      : allEnabled
                      ? "bg-status-complete/15 text-status-complete"
                      : "bg-primary/15 text-primary"
                  }`}
                  dir="ltr"
                >
                  {enabledInGroup}/{group.keys.length}
                </span>
                {!disabled && (
                  <button
                    type="button"
                    onClick={() => onToggleGroup(group.keys)}
                    className="rounded-md border border-border bg-surface px-2 py-0.5 text-[10px] font-semibold text-muted-foreground transition hover:border-primary/40 hover:text-foreground"
                  >
                    {allEnabled
                      ? english
                        ? "None"
                        : "إلغاء"
                      : english
                      ? "All"
                      : "الكل"}
                  </button>
                )}
              </div>
            </div>

            {/* Permission Rows */}
            <div className="divide-y divide-border/70 p-1.5">
              {group.keys.map((key) => {
                const checked = selected.has(key);
                const changed = checked !== baseline.has(key);
                return (
                  <button
                    key={key}
                    type="button"
                    role="switch"
                    aria-checked={checked}
                    disabled={disabled}
                    onClick={() => onToggle(key)}
                    className={`flex w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-start transition ${
                      disabled
                        ? "cursor-default"
                        : checked
                        ? "bg-accent/55 hover:bg-accent/80"
                        : "hover:bg-muted/50"
                    } ${changed ? "ring-1 ring-inset ring-warning/50" : ""}`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-semibold text-foreground">
                          {english ? PERMISSION_LABELS_EN[key] : PERMISSION_LABELS[key]}
                        </span>
                        {changed && (
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning"
                            aria-hidden="true"
                          />
                        )}
                      </div>
                      {!compact && (
                        <p className="truncate font-mono text-[10px] text-muted-foreground" dir="ltr">
                          {key}
                        </p>
                      )}
                    </div>

                    {/* Semantic Theme Toggle Switch */}
                    <span
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
                        checked
                          ? "border-primary bg-primary"
                          : "border-input bg-muted"
                      }`}
                      aria-hidden="true"
                    >
                      <span
                        className={`grid h-3.5 w-3.5 place-items-center rounded-full bg-surface shadow-xs transition-transform ${
                          checked
                            ? english
                              ? "translate-x-4 text-primary"
                              : "-translate-x-4 text-primary"
                            : english
                            ? "translate-x-0.5 text-transparent"
                            : "-translate-x-0.5 text-transparent"
                        }`}
                      >
                        <Check className="h-2.5 w-2.5 stroke-[3]" />
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
