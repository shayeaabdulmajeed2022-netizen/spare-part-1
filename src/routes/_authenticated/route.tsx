import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    // بدون إنترنت: اعتمد على الجلسة المحفوظة محلياً بدل التحقق عبر الشبكة
    const offline = typeof navigator !== "undefined" && !navigator.onLine;
    if (offline) {
      const { data } = await supabase.auth.getSession();
      if (!data.session?.user) throw redirect({ to: "/auth" });
      return { user: data.session.user };
    }
    try {
      const { data, error } = await supabase.auth.getUser();
      if (error || !data.user) throw redirect({ to: "/auth" });
      return { user: data.user };
    } catch (err) {
      if (err && typeof err === "object" && "to" in (err as any)) throw err;
      const { data } = await supabase.auth.getSession();
      if (!data.session?.user) throw redirect({ to: "/auth" });
      return { user: data.session.user };
    }
  },
  component: () => <Outlet />,
});
