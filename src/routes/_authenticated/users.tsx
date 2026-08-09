import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Plus, Trash2, KeyRound, Save, ShieldCheck, UserPlus, Users } from "lucide-react";
import { toast } from "sonner";
import { AppHeader } from "@/components/parts/AppHeader";
import { PermissionGate } from "@/components/parts/NoAccess";
import { PERMISSION_GROUPS, PERMISSION_LABELS, type PermissionKey } from "@/lib/permissions";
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
  permissions: string[];
}

function UsersPage() {
  const fetchUsers = useServerFn(listAppUsers);
  const addUser = useServerFn(createAppUser);
  const savePerms = useServerFn(setUserPermissions);
  const removeUser = useServerFn(deleteAppUser);
  const setPassword = useServerFn(resetUserPassword);

  const [users, setUsers] = useState<AppUserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [draft, setDraft] = useState({ username: "", email: "", password: "", fullName: "" });
  const [draftPerms, setDraftPerms] = useState<Set<string>>(new Set());
  const [edited, setEdited] = useState<Record<string, Set<string>>>({});

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const rows = (await fetchUsers()) as AppUserRow[];
      setUsers(rows);
      setEdited({});
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تحميل المستخدمين");
    } finally {
      setLoading(false);
    }
  }, [fetchUsers]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const permsFor = (u: AppUserRow) => edited[u.id] ?? new Set(u.permissions);

  const toggle = (u: AppUserRow, key: PermissionKey) => {
    const current = new Set(permsFor(u));
    if (current.has(key)) current.delete(key);
    else current.add(key);
    setEdited((prev) => ({ ...prev, [u.id]: current }));
  };

  const save = async (u: AppUserRow) => {
    setBusy(true);
    try {
      await savePerms({ data: { userId: u.id, permissions: Array.from(permsFor(u)) } });
      toast.success(`تم حفظ صلاحيات ${u.username}`);
      await reload();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر حفظ الصلاحيات");
    } finally {
      setBusy(false);
    }
  };

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await addUser({
        data: {
          username: draft.username.trim(),
          email: draft.email.trim(),
          password: draft.password,
          fullName: draft.fullName.trim(),
          permissions: Array.from(draftPerms),
        },
      });
      toast.success("تم إنشاء المستخدم");
      setShowAdd(false);
      setDraft({ username: "", email: "", password: "", fullName: "" });
      setDraftPerms(new Set());
      await reload();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر إنشاء المستخدم");
    } finally {
      setBusy(false);
    }
  };

  const doDelete = async (u: AppUserRow) => {
    if (!confirm(`حذف المستخدم ${u.username}؟`)) return;
    setBusy(true);
    try {
      await removeUser({ data: { userId: u.id } });
      toast.success("تم حذف المستخدم");
      await reload();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر حذف المستخدم");
    } finally {
      setBusy(false);
    }
  };

  const doResetPassword = async (u: AppUserRow) => {
    const pwd = prompt(`كلمة مرور جديدة لـ ${u.username} (6 أحرف على الأقل)`);
    if (!pwd) return;
    setBusy(true);
    try {
      await setPassword({ data: { userId: u.id, password: pwd } });
      toast.success("تم تغيير كلمة المرور");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تغيير كلمة المرور");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-background" dir="rtl">
      <AppHeader
        title="إدارة المستخدمين"
        subtitle="الحسابات والصلاحيات"
        accent="indigo"
        actions={[{ label: "إضافة مستخدم", icon: UserPlus, onClick: () => setShowAdd(true) }]}
      />

      <main className="max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {showAdd && (
          <form onSubmit={create} className="bg-card border border-border rounded-2xl p-6 shadow-lg space-y-4">
            <h2 className="font-bold text-lg flex items-center gap-2 text-foreground">
              <Plus className="w-5 h-5" /> مستخدم جديد
            </h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <input required maxLength={50} placeholder="اسم المستخدم" value={draft.username}
                onChange={(e) => setDraft({ ...draft, username: e.target.value })}
                className="px-4 py-2.5 rounded-xl border border-input bg-background" />
              <input required maxLength={120} placeholder="الاسم الكامل" value={draft.fullName}
                onChange={(e) => setDraft({ ...draft, fullName: e.target.value })}
                className="px-4 py-2.5 rounded-xl border border-input bg-background" />
              <input required type="email" dir="ltr" maxLength={255} placeholder="البريد الإلكتروني" value={draft.email}
                onChange={(e) => setDraft({ ...draft, email: e.target.value })}
                className="px-4 py-2.5 rounded-xl border border-input bg-background text-left" />
              <input required type="password" dir="ltr" minLength={6} placeholder="كلمة المرور" value={draft.password}
                onChange={(e) => setDraft({ ...draft, password: e.target.value })}
                className="px-4 py-2.5 rounded-xl border border-input bg-background text-left" />
            </div>
            <PermissionChecklist
              selected={draftPerms}
              onToggle={(key) => {
                const next = new Set(draftPerms);
                if (next.has(key)) next.delete(key);
                else next.add(key);
                setDraftPerms(next);
              }}
            />
            <div className="flex gap-2">
              <button disabled={busy} type="submit"
                className="px-5 py-2.5 rounded-xl bg-primary text-primary-foreground font-semibold disabled:opacity-60">
                {busy ? "جارٍ الحفظ..." : "إنشاء"}
              </button>
              <button type="button" onClick={() => setShowAdd(false)}
                className="px-5 py-2.5 rounded-xl border border-border font-semibold">إلغاء</button>
            </div>
          </form>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-24">
            <Loader2 className="w-8 h-8 animate-spin text-primary" />
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex items-center gap-2 text-muted-foreground text-sm font-semibold">
              <Users className="w-4 h-4" /> {users.length} مستخدم
            </div>
            {users.map((u) => (
              <div key={u.id} className="bg-card border border-border rounded-2xl p-6 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-bold text-foreground">{u.username}</h3>
                      {u.is_super_admin && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-1 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                          <ShieldCheck className="w-3 h-3" /> Super Admin
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5" dir="ltr">{u.email}</p>
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => void doResetPassword(u)} disabled={busy}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-border text-sm font-semibold">
                      <KeyRound className="w-4 h-4" /> كلمة المرور
                    </button>
                    {!u.is_super_admin && (
                      <>
                        <button onClick={() => void save(u)} disabled={busy}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-primary text-primary-foreground text-sm font-semibold disabled:opacity-60">
                          <Save className="w-4 h-4" /> حفظ الصلاحيات
                        </button>
                        <button onClick={() => void doDelete(u)} disabled={busy}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-destructive/40 text-destructive text-sm font-semibold">
                          <Trash2 className="w-4 h-4" /> حذف
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {u.is_super_admin ? (
                  <p className="text-sm text-muted-foreground">
                    المدير الأعلى يمتلك جميع الصلاحيات تلقائيًا ولا يمكن تقييده.
                  </p>
                ) : (
                  <PermissionChecklist selected={permsFor(u)} onToggle={(key) => toggle(u, key)} />
                )}
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}

function PermissionChecklist({
  selected,
  onToggle,
}: {
  selected: Set<string>;
  onToggle: (key: PermissionKey) => void;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {PERMISSION_GROUPS.map((group) => (
        <div key={group.title} className="rounded-xl border border-border bg-muted/30 p-4">
          <div className="text-xs font-bold text-muted-foreground uppercase tracking-wide mb-2">
            {group.title}
          </div>
          <div className="space-y-1.5">
            {group.keys.map((key) => (
              <label key={key} className="flex items-center gap-2 text-sm text-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={selected.has(key)}
                  onChange={() => onToggle(key)}
                  className="w-4 h-4 accent-primary"
                />
                {PERMISSION_LABELS[key]}
              </label>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
