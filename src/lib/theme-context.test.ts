import { describe, expect, it } from "vitest";
import {
  DEFAULT_THEME,
  LAST_THEME_KEY,
  isValidTheme,
  resolveInitialTheme,
  themeStorageKey,
} from "./theme-context";

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, val: string) => {
      map.set(key, val);
    },
  };
}

describe("theme-context helpers", () => {
  it("validates only the 4 supported theme IDs", () => {
    expect(isValidTheme("steel-blue")).toBe(true);
    expect(isValidTheme("dark-industrial")).toBe(true);
    expect(isValidTheme("clean-light")).toBe(true);
    expect(isValidTheme("emerald-tech")).toBe(true);
    expect(isValidTheme("neon-pink")).toBe(false);
    expect(isValidTheme(null)).toBe(false);
  });

  it("builds safe per-user storage keys with guest fallback", () => {
    expect(themeStorageKey("user-123_abc")).toBe("app-theme-user-123_abc");
    expect(themeStorageKey(null)).toBe("app-theme-guest");
    expect(themeStorageKey("../evil")).toBe("app-theme-guest");
  });

  it("prefers user-specific theme, then last theme, then guest, then legacy theme", () => {
    expect(resolveInitialTheme(createMemoryStorage(), "u1")).toBe(DEFAULT_THEME);
    expect(
      resolveInitialTheme(
        createMemoryStorage({ "app-theme-u1": "emerald-tech", [LAST_THEME_KEY]: "clean-light" }),
        "u1",
      ),
    ).toBe("emerald-tech");
    expect(
      resolveInitialTheme(createMemoryStorage({ [LAST_THEME_KEY]: "clean-light" }), "u2"),
    ).toBe("clean-light");
    expect(
      resolveInitialTheme(createMemoryStorage({ "app-theme-guest": "dark-industrial" }), null),
    ).toBe("dark-industrial");
    expect(resolveInitialTheme(createMemoryStorage({ theme: "dark" }), null)).toBe(
      "dark-industrial",
    );
    expect(resolveInitialTheme(createMemoryStorage({ theme: "invalid" }), null)).toBe(
      DEFAULT_THEME,
    );
  });
});
