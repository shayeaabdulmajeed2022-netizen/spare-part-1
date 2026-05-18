import { Link } from "@tanstack/react-router";
import { Package, FileSpreadsheet, FileText, AlertCircle, Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";

const NAV = [
  { to: "/", label: "المواد", icon: Package },
  { to: "/orders", label: "الطلبات", icon: FileSpreadsheet },
  { to: "/materials-with-orders", label: "مواد لها طلبات", icon: AlertCircle },
  { to: "/indents", label: "الإندنتات", icon: FileText },
] as const;

export function AppHeader({ title, subtitle, accent = "primary", children }: {
  title: string;
  subtitle?: string;
  accent?: "primary" | "purple" | "orange" | "indigo";
  children?: React.ReactNode;
}) {
  const [dark, setDark] = useState(false);

  useEffect(() => {
    setDark(document.documentElement.classList.contains("dark"));
  }, []);

  const toggle = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    try { localStorage.setItem("theme", next ? "dark" : "light"); } catch {}
  };

  const accentClass = {
    primary: "from-primary to-primary",
    purple: "from-purple-500 to-purple-600",
    orange: "from-orange-500 to-orange-600",
    indigo: "from-indigo-500 to-indigo-600",
  }[accent];

  return (
    <header className="bg-card shadow-md border-b border-border sticky top-0 z-30 backdrop-blur supports-[backdrop-filter]:bg-card/90">
      <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className={`p-2 sm:p-3 rounded-xl shadow-lg bg-gradient-to-br ${accentClass}`}>
              <Package className="w-6 h-6 sm:w-7 sm:h-7 text-white" />
            </div>
            <div>
              <h1 className="text-lg sm:text-2xl font-bold text-foreground">{title}</h1>
              {subtitle && <p className="hidden sm:block text-xs text-muted-foreground mt-0.5">{subtitle}</p>}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <nav className="hidden md:flex items-center gap-1 bg-muted/60 p-1 rounded-xl border border-border">
              {NAV.map((n) => (
                <Link
                  key={n.to}
                  to={n.to}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-semibold text-muted-foreground hover:text-foreground hover:bg-card transition-colors"
                  activeProps={{ className: "flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-semibold bg-card text-foreground shadow-sm" }}
                  activeOptions={{ exact: n.to === "/" }}
                >
                  <n.icon className="w-4 h-4" />
                  {n.label}
                </Link>
              ))}
            </nav>

            <button
              onClick={toggle}
              aria-label="تبديل الوضع الليلي"
              className="p-2.5 bg-muted hover:bg-muted/70 rounded-xl transition-colors text-foreground"
            >
              {dark ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
            </button>

            {children}
          </div>
        </div>

        {/* Mobile nav */}
        <nav className="md:hidden mt-3 flex gap-1 overflow-x-auto bg-muted/60 p-1 rounded-xl border border-border">
          {NAV.map((n) => (
            <Link
              key={n.to}
              to={n.to}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold text-muted-foreground whitespace-nowrap"
              activeProps={{ className: "flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-card text-foreground whitespace-nowrap shadow-sm" }}
              activeOptions={{ exact: n.to === "/" }}
            >
              <n.icon className="w-4 h-4" />
              {n.label}
            </Link>
          ))}
        </nav>
      </div>
    </header>
  );
}
