import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/lib/auth-context";

export type ThemeId = "steel-blue" | "dark-industrial" | "clean-light" | "emerald-tech";

export const DEFAULT_THEME: ThemeId = "steel-blue";
export const LAST_THEME_KEY = "app-theme-last";

export interface ThemeDefinition {
  id: ThemeId;
  nameAr: string;
  nameEn: string;
  descAr: string;
  descEn: string;
  badgeAr: string;
  badgeEn: string;
  isDark: boolean;
  swatches: {
    bg: string;
    surface: string;
    sidebar: string;
    primary: string;
    accent: string;
    text: string;
    border: string;
  };
}

export const THEME_DEFINITIONS: readonly ThemeDefinition[] = [
  {
    id: "steel-blue",
    nameAr: "الفولاذي الأزرق",
    nameEn: "Steel Blue",
    descAr: "الطابع الصناعي الهندسي الافتراضي بتباين واضح ومتوازن للاستخدام اليومي.",
    descEn: "Default industrial engineering palette with balanced contrast for daily work.",
    badgeAr: "الافتراضي",
    badgeEn: "Default",
    isDark: false,
    swatches: {
      bg: "#f4f7f9",
      surface: "#ffffff",
      sidebar: "#1f2e3b",
      primary: "#1e6e8c",
      accent: "#dcebf1",
      text: "#1a2835",
      border: "#d8e2e9",
    },
  },
  {
    id: "dark-industrial",
    nameAr: "الصناعي الداكن",
    nameEn: "Dark Industrial",
    descAr: "داكن مريح للعين في بيئة المستودعات والإضاءة المنخفضة مع تمييز عنبري.",
    descEn: "Low-glare Slate & Amber palette built for warehouses and dim environments.",
    badgeAr: "مريح للعين",
    badgeEn: "Low Light",
    isDark: true,
    swatches: {
      bg: "#121720",
      surface: "#1d2430",
      sidebar: "#0c1017",
      primary: "#eab308",
      accent: "#2c3545",
      text: "#f1f5f9",
      border: "#334155",
    },
  },
  {
    id: "clean-light",
    nameAr: "الفاتح النظيف",
    nameEn: "Clean Light",
    descAr: "تصميم فاتح ومحايد بألوان هادئة مثالي للطباعة والعمل النهاري المكتبي.",
    descEn: "Crisp neutral White & Indigo palette ideal for daylight use and printing.",
    badgeAr: "للطباعة",
    badgeEn: "Print Ready",
    isDark: false,
    swatches: {
      bg: "#fafafe",
      surface: "#ffffff",
      sidebar: "#f1f2f9",
      primary: "#4338ca",
      accent: "#e5e7fa",
      text: "#18182b",
      border: "#e2e4f0",
    },
  },
  {
    id: "emerald-tech",
    nameAr: "التقني الزمردي",
    nameEn: "Emerald Tech",
    descAr: "هوية هندسية تقنية عصرية تجمع هدوء الرمادي الداكن ووضوح الزمردي.",
    descEn: "Modern technical Slate & Emerald theme with sharp operational hierarchy.",
    badgeAr: "عصري",
    badgeEn: "Modern",
    isDark: false,
    swatches: {
      bg: "#f2f7f6",
      surface: "#ffffff",
      sidebar: "#13292c",
      primary: "#047857",
      accent: "#d1fae5",
      text: "#13252a",
      border: "#d1e0de",
    },
  },
] as const;

const THEME_IDS = new Set<string>(THEME_DEFINITIONS.map((t) => t.id));

export function isValidTheme(value: unknown): value is ThemeId {
  return typeof value === "string" && THEME_IDS.has(value);
}

export function themeStorageKey(userId?: string | null): string {
  const safeId = userId && /^[a-zA-Z0-9_-]{1,128}$/.test(userId) ? userId : "guest";
  return `app-theme-${safeId}`;
}

export function resolveInitialTheme(
  storage: Pick<Storage, "getItem"> | null | undefined,
  userId?: string | null,
): ThemeId {
  if (!storage) return DEFAULT_THEME;
  try {
    if (userId) {
      const userTheme = storage.getItem(themeStorageKey(userId));
      if (isValidTheme(userTheme)) return userTheme;
    }
    const lastTheme = storage.getItem(LAST_THEME_KEY);
    if (isValidTheme(lastTheme)) return lastTheme;
    const guestTheme = storage.getItem(themeStorageKey(null));
    if (isValidTheme(guestTheme)) return guestTheme;
    const legacy = storage.getItem("theme");
    if (legacy === "dark") return "dark-industrial";
    if (legacy === "light") return "steel-blue";
  } catch {
    return DEFAULT_THEME;
  }
  return DEFAULT_THEME;
}

export function applyThemeToDom(theme: ThemeId): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.setAttribute("data-theme", theme);
  root.classList.toggle("dark", theme === "dark-industrial");
  const def = THEME_DEFINITIONS.find((t) => t.id === theme);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta && def) {
    meta.setAttribute("content", def.swatches.bg);
  }
}

export function persistTheme(theme: ThemeId, userId?: string | null): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(themeStorageKey(userId), theme);
    localStorage.setItem(LAST_THEME_KEY, theme);
    localStorage.setItem("theme", theme === "dark-industrial" ? "dark" : "light");
  } catch {
    /* Storage quota or privacy mode fallback — DOM theme still applies. */
  }
}

interface ThemeContextValue {
  theme: ThemeId;
  setTheme: (theme: ThemeId) => void;
  isDark: boolean;
  themes: readonly ThemeDefinition[];
  currentTheme: ThemeDefinition;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;

  const [theme, setThemeState] = useState<ThemeId>(() => {
    if (typeof window === "undefined") return DEFAULT_THEME;
    const attr = document.documentElement.getAttribute("data-theme");
    if (isValidTheme(attr)) return attr;
    return resolveInitialTheme(window.localStorage, null);
  });

  // Sync per-user preference when auth resolves or account changes (works offline).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const next = resolveInitialTheme(window.localStorage, userId);
    setThemeState(next);
    applyThemeToDom(next);
  }, [userId]);

  // Apply DOM attribute immediately whenever theme changes.
  useEffect(() => {
    applyThemeToDom(theme);
  }, [theme]);

  // Keep multiple open tabs synchronized seamlessly.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onStorage = (e: StorageEvent) => {
      if (e.key === themeStorageKey(userId) || e.key === LAST_THEME_KEY) {
        if (isValidTheme(e.newValue)) {
          setThemeState(e.newValue);
          applyThemeToDom(e.newValue);
        }
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [userId]);

  const setTheme = useCallback(
    (next: ThemeId) => {
      if (!isValidTheme(next)) return;
      setThemeState(next);
      applyThemeToDom(next);
      persistTheme(next, userId);
    },
    [userId],
  );

  const currentTheme = useMemo(
    () => THEME_DEFINITIONS.find((t) => t.id === theme) ?? THEME_DEFINITIONS[0],
    [theme],
  );

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      setTheme,
      isDark: currentTheme.isDark,
      themes: THEME_DEFINITIONS,
      currentTheme,
    }),
    [theme, setTheme, currentTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useTheme must be used within ThemeProvider");
  }
  return ctx;
}
