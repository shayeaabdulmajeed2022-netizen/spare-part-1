import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { PermissionKey } from "@/lib/permissions";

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
}

const AuthContext = createContext<AuthState | null>(null);

type AuthCache = { profile: AuthProfile | null; permissions: string[] };

function authCacheKey(userId: string) {
  return `auth-cache:${userId}`;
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

  const load = useCallback(async (activeSession: Session | null) => {
    setSession(activeSession);
    if (!activeSession?.user) {
      setProfile(null);
      setPermissions(new Set());
      setLoading(false);
      return;
    }
    // استخدم النسخة المحفوظة فوراً (تعمل بدون إنترنت)
    const cached = readAuthCache(activeSession.user.id);
    if (cached) {
      setProfile(cached.profile);
      setPermissions(new Set(cached.permissions));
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
      setProfile(nextProfile);
      const { data: perms } = await supabase
        .from("user_permissions")
        .select("permission")
        .eq("user_id", activeSession.user.id);
      const nextPerms = (perms ?? []).map((p) => p.permission);
      setPermissions(new Set(nextPerms));
      writeAuthCache(activeSession.user.id, { profile: nextProfile, permissions: nextPerms });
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
    const can = (permission: PermissionKey) => superAdmin || permissions.has(permission);
    return {
      loading,
      user: session?.user ?? null,
      session,
      profile,
      permissions,
      can,
      canAny: (list) => list.some(can),
      refresh: async () => {
        const { data } = await supabase.auth.getSession();
        await load(data.session);
      },
      signOut: async () => {
        await supabase.auth.signOut();
        window.location.href = "/auth";
      },
    };
  }, [loading, session, profile, permissions, load]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
