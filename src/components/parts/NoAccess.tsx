import { Link } from "@tanstack/react-router";
import { ShieldAlert, Loader2 } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import type { PermissionKey } from "@/lib/permissions";

export function NoAccess({ message }: { message?: string }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4">
      <div className="max-w-md w-full text-center bg-card border border-border rounded-2xl shadow-xl p-8">
        <div className="mx-auto w-16 h-16 rounded-2xl bg-destructive/10 flex items-center justify-center mb-4">
          <ShieldAlert className="w-8 h-8 text-destructive" />
        </div>
        <h1 className="text-xl font-bold text-foreground">
          {message ?? "ليس لديك صلاحية للوصول إلى هذه الصفحة"}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          تواصل مع مدير النظام لمنحك الصلاحية المناسبة.
        </p>
        <Link
          to="/"
          className="mt-6 inline-flex items-center justify-center rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground hover:opacity-90"
        >
          العودة للرئيسية
        </Link>
      </div>
    </div>
  );
}

export function PermissionGate({
  permission,
  children,
}: {
  permission: PermissionKey;
  children: React.ReactNode;
}) {
  const { loading, can } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }
  if (!can(permission)) return <NoAccess />;
  return <>{children}</>;
}
