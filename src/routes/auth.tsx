import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Loader2, LogIn, Package, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/department-client";
import { ThemeSwitcherButton } from "@/components/parts/ThemeSwitcher";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "تسجيل الدخول — إدارة قطع الغيار" },
      { name: "description", content: "سجّل الدخول للوصول إلى نظام إدارة المواد والإندنتات والمخزون." },
      { property: "og:title", content: "تسجيل الدخول — إدارة قطع الغيار" },
      { property: "og:description", content: "سجّل الدخول للوصول إلى نظام إدارة المواد والإندنتات والمخزون." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const [checking, setChecking] = useState(true);
  const [bootstrap, setBootstrap] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [username, setUsername] = useState("shayea");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let mounted = true;
    (async () => {
      const { data: sess } = await supabase.auth.getSession();
      if (sess.session) {
        void navigate({ to: "/", replace: true });
        return;
      }
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        if (mounted) setChecking(false);
        return;
      }
      const { data } = await supabase.rpc("needs_bootstrap");
      if (mounted) {
        setBootstrap(data === true);
        setChecking(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [navigate]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      if (bootstrap) {
        const { error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            emailRedirectTo: window.location.origin,
            data: { username: username.trim() || "shayea" },
          },
        });
        if (error) throw error;
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (signInError) {
          toast.success("تم إنشاء الحساب. يرجى تأكيد البريد ثم تسجيل الدخول.");
          setBootstrap(false);
          return;
        }
        toast.success("تم إنشاء حساب المدير الأعلى");
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (error) throw error;
        toast.success("تم تسجيل الدخول");
      }
      window.location.href = "/";
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تسجيل الدخول");
    } finally {
      setBusy(false);
    }
  };

  if (checking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <main className="relative min-h-screen flex items-center justify-center bg-gradient-to-br from-background via-background to-primary/5 px-4">
      <div className="absolute top-4 end-4">
        <ThemeSwitcherButton showSettingsLink={false} />
      </div>
      <div className="w-full max-w-md bg-card border border-border rounded-2xl shadow-2xl p-8">
        <div className="flex flex-col items-center text-center mb-6">
          <div className="p-3 rounded-2xl bg-gradient-to-br from-primary to-primary/70 shadow-lg mb-3">
            <Package className="w-8 h-8 text-primary-foreground" />
          </div>
          <h1 className="text-2xl font-bold text-foreground">إدارة قطع الغيار</h1>
          <p className="text-sm text-muted-foreground mt-1">
            {bootstrap ? "إنشاء حساب المدير الأعلى (Super Admin)" : "سجّل الدخول للمتابعة"}
          </p>
        </div>

        <form onSubmit={submit} className="space-y-4">
          {bootstrap && (
            <div>
              <label className="block text-sm font-semibold mb-1.5 text-foreground">اسم المستخدم</label>
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                maxLength={50}
                required
                className="w-full px-4 py-2.5 rounded-xl border border-input bg-background text-foreground"
              />
            </div>
          )}
          <div>
            <label className="block text-sm font-semibold mb-1.5 text-foreground">البريد الإلكتروني</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              maxLength={255}
              required
              dir="ltr"
              className="w-full px-4 py-2.5 rounded-xl border border-input bg-background text-foreground text-left"
            />
          </div>
          <div>
            <label className="block text-sm font-semibold mb-1.5 text-foreground">كلمة المرور</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={6}
              maxLength={128}
              required
              dir="ltr"
              className="w-full px-4 py-2.5 rounded-xl border border-input bg-background text-foreground text-left"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-primary text-primary-foreground font-semibold shadow-lg hover:opacity-90 disabled:opacity-60"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : bootstrap ? <ShieldCheck className="w-4 h-4" /> : <LogIn className="w-4 h-4" />}
            {bootstrap ? "إنشاء الحساب" : "تسجيل الدخول"}
          </button>
        </form>

        {!bootstrap && (
          <p className="mt-5 text-xs text-center text-muted-foreground">
            الحسابات يتم إنشاؤها من قبل مدير النظام فقط.
          </p>
        )}
      </div>
    </main>
  );
}
