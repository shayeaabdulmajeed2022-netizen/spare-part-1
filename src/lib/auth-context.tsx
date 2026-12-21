import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { PermissionKey } from "@/lib/permissions";
import { getDepartmentScope, setDepartmentScope } from "./department-scope";
import { getQueue, isQueueSyncing, hasLegacyQueue } from "./offline-queue";

export interface AuthProfile {
  id: string;
  username: string;
  email: string | null;
  full_name: string | null;
  is_super_admin: boolean;
}

interface AuthState {
  loading: boolean;
  user: User | null;
  session: Session | null;
  profile: AuthProfile | null;
  permissions: Set<string>;
  can: (permission: PermissionKey) => boolean;
  canAny: (permissions: PermissionKey[]) => boolean;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
  department: { id: string; name: string } | null;
  departments: { id: string; name: string }[];
  isDepartmentManager: boolean;
  switchDepartment: (id: string) => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

type AuthCache = { profile: AuthProfile | null; permissions: string[]; department: { id: string; name: string } | null; departments: { id: string; name: string }[]; isDepartmentManager: boolean; isRoleAdmin?: boolean };

export function authCacheKey(userId: string) {
  return `auth-cache:departments:${userId}`;
}

function readAuthCache(userId: string): AuthCache | null {
  try {
    const raw = localStorage.getItem(authCacheKey(userId));
    return raw ? (JSON.parse(raw) as AuthCache) : null;
  } catch {
    return null;
  }
}

function writeAuthCache(userId: string, value: AuthCache) {
  try {
    localStorage.setItem(authCacheKey(userId), JSON.stringify(value));
  } catch {}
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<AuthProfile | null>(null);
  const [permissions, setPermissions] = useState<Set<string>>(new Set());
  const [department, setDepartment] = useState<AuthState["department"]>(null);
  const [departments, setDepartments] = useState<AuthState["departments"]>([]);
  const [isDepartmentManager, setIsDepartmentManager] = useState(false);
  const [isRoleAdmin, setIsRoleAdmin] = useState(false);

  const load = useCallback(async (activeSession: Session | null) => {
    setSession(activeSession);
    if (!activeSession?.user) {
      setProfile(null);
      setPermissions(new Set());
      setDepartment(null); setDepartments([]); setIsDepartmentManager(false); setIsRoleAdmin(false); setDepartmentScope(null);
      setLoading(false);
      return;
    }
    // استخدم النسخة المحفوظة فوراً (تعمل بدون إنترنت)
    const cached = readAuthCache(activeSession.user.id);
    if (cached) {
      setProfile(cached.profile);
      setPermissions(new Set(cached.permissions));
      setDepartment(cached.department); setDepartments(cached.departments); setIsDepartmentManager(cached.isDepartmentManager); setIsRoleAdmin(cached.isRoleAdmin === true);
      setDepartmentScope(cached.department ? { userId: activeSession.user.id, departmentId: cached.department.id } : null);
      setLoading(false);
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setLoading(false);
      if (!cached) {
        setProfile(null);
        setPermissions(new Set());
      }
      return;
    }
    try {
      const { data: prof } = await supabase.rpc("ensure_profile", {
        _username: activeSession.user.user_metadata?.["username"] ?? "",
      });
      const row = Array.isArray(prof) ? prof[0] : prof;
      const nextProfile = row ? (row as AuthProfile) : null;
      const [{ data: departmentId, error: scopeError }, { data: allDepartments, error: departmentsError }, { data: membership }] = await Promise.all([
        supabase.rpc("current_department"),
        supabase.from("departments").select("id,name").order("name"),
        supabase.from("department_members").select("role,department_id").eq("user_id", activeSession.user.id).maybeSingle(),
      ]);
      if (scopeError || departmentsError) throw new Error("تعذر تحميل القسم");
      const nextDepartment = (allDepartments ?? []).find((d) => d.id === departmentId) ?? null;
      const oldScope = getDepartmentScope();
      if (oldScope && nextDepartment && oldScope.userId === activeSession.user.id && oldScope.departmentId !== nextDepartment.id) {
        writeAuthCache(activeSession.user.id, { profile: nextProfile, permissions: [], department: nextDepartment, departments: allDepartments ?? [], isDepartmentManager: membership?.role === "manager" });
        window.location.reload(); return;
      }
      setDepartmentScope(nextDepartment ? { userId: activeSession.user.id, departmentId: nextDepartment.id } : null);
      setProfile(nextProfile); setDepartment(nextDepartment); setDepartments(allDepartments ?? []); setIsDepartmentManager(membership?.role === "manager");
      const [{ data: perms }, { data: roleRows }] = await Promise.all([
        supabase
          .from("user_permissions")
          .select("permission")
          .eq("user_id", activeSession.user.id),
        supabase
          .from("user_roles")
          .select("role")
          .eq("user_id", activeSession.user.id),
      ]);
      const nextPerms = (perms ?? []).map((p) => p.permission);
      const nextIsRoleAdmin = (roleRows ?? []).some((r) => {
        const val = typeof r.role === "string" ? r.role.toLowerCase() : "";
        return val === "super_admin" || val === "admin";
      });
      setPermissions(new Set(nextPerms));
      setIsRoleAdmin(nextIsRoleAdmin);
      writeAuthCache(activeSession.user.id, { profile: nextProfile, permissions: nextPerms, department: nextDepartment, departments: allDepartments ?? [], isDepartmentManager: membership?.role === "manager", isRoleAdmin: nextIsRoleAdmin });
    } catch {
      if (!cached) {
        setProfile(null);
        setPermissions(new Set());
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (!mounted) return;
      if (event === "TOKEN_REFRESHED") {
        setSession(s);
        return;
      }
      void load(s);
    });
    void supabase.auth.getSession().then(({ data }) => {
      if (mounted) void load(data.session);
    });
    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, [load]);

  const value = useMemo<AuthState>(() => {
    const superAdmin = profile?.is_super_admin === true;
    const can = (permission: PermissionKey) => !!department && (superAdmin || (permission === "users_manage" && isDepartmentManager) || (permission === "storage_manage" && isRoleAdmin) || permissions.has(permission));
    return {
      loading,
      user: session?.user ?? null,
      session,
      profile,
      permissions,
      department, departments, isDepartmentManager,
      switchDepartment: async (id) => {
        if (!superAdmin || !session?.user || !departments.some((d) => d.id === id)) throw new Error("لا تملك صلاحية تغيير القسم");
        if (!navigator.onLine) throw new Error("تغيير القسم يحتاج اتصالًا بالإنترنت");
        if (getQueue().length || isQueueSyncing() || hasLegacyQueue()) throw new Error("أكمل معالجة العمليات المعلقة قبل تغيير القسم");
        const { error } = await supabase.from("department_preferences").upsert({ user_id: session.user.id, department_id: id });
        if (error) throw new Error("تعذر تغيير القسم");
        localStorage.removeItem(authCacheKey(session.user.id));
        window.location.reload();
      },
      can,
      canAny: (list) => list.some(can),
      refresh: async () => {
        const { data } = await supabase.auth.getSession();
        await load(data.session);
      },
      signOut: async () => {
        setDepartmentScope(null);
        await supabase.auth.signOut();
        window.location.href = "/auth";
      },
    };
  }, [loading, session, profile, permissions, load, department, departments, isDepartmentManager, isRoleAdmin]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
