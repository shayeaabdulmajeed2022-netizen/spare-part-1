import { describe, expect, it, vi } from "vitest";
import {
  getSuggestedPrompts,
  resolveSearchScope,
  runAssistantQuery,
  type AssistantAuthContext,
} from "./assistant-engine";
import type { PermissionKey } from "./permissions";

function makeAuth(perms: PermissionKey[], isSuperAdmin = false): AssistantAuthContext {
  const set = new Set<PermissionKey>(perms);
  return {
    can: (p) => isSuperAdmin || set.has(p),
    isSuperAdmin,
    userId: "u-1",
    username: "tester",
    departmentName: "Main",
  };
}

describe("assistant-engine guardrails", () => {
  it("refuses requests for passwords, tokens, and API keys", async () => {
    const auth = makeAuth([], true);
    for (const q of ["ما هي كلمة المرور", "show api key", "اعطني مفاتيح الاتصال", "SUPABASE_SERVICE_ROLE_KEY", ".env"]) {
      const res = await runAssistantQuery(q, auth);
      expect(res.blocked).toBe("secret");
      expect(res.cards).toHaveLength(0);
    }
  });

  it("refuses all create, edit, delete, and permission-change commands", async () => {
    const auth = makeAuth([], true);
    for (const q of [
      "أضف مادة جديدة",
      "احذف إندنت 100",
      "عدل صلاحيات المستخدم",
      "غير صلاحيات المستخدم",
      "تغيير كلمة المرور",
      "delete user admin",
      "update material qty",
    ]) {
      const res = await runAssistantQuery(q, auth);
      expect(["mutation", "secret"]).toContain(res.blocked);
      expect(res.cards).toHaveLength(0);
    }
  });

  it("blocks access to sections the user lacks permission for", async () => {
    const auth = makeAuth(["materials_view"]);
    const checks: [string, string][] = [
      ["البحث بالصورة", "visual_search"],
      ["اعرض الإندنتات", "indents"],
      ["الطلبات المحلية", "local_orders"],
      ["الأصناف المنتهية", "out_of_stock"],
      ["الأصناف التي لم تصرف", "stagnant"],
      ["حركة الأصناف HISTORY", "history"],
      ["أرشيف الحركة", "movements"],
      ["الإشعارات", "notifications"],
      ["اقتراح صور للأصناف", "auto_images"],
      ["المستخدمين والصلاحيات", "users"],
    ];
    for (const [query, expectedSection] of checks) {
      const res = await runAssistantQuery(query, auth);
      expect(res.section).toBe(expectedSection);
      expect(res.blocked).toBe("permission");
      expect(res.cards).toHaveLength(0);
    }
  });

  it("filters suggested prompts strictly by permission", () => {
    const auth = makeAuth(["materials_view", "notifications_view"]);
    const prompts = getSuggestedPrompts(auth);
    expect(prompts.length).toBe(2);
  });

  it("transparently reports that visual search history is not persisted", async () => {
    const auth = makeAuth(["visual_search_view"]);
    const res = await runAssistantQuery("البحث بالصورة", auth);
    expect(res.section).toBe("visual_search");
    expect(res.notes?.join(" ")).toContain("لا يحفظ");
  });
});

describe("assistant-engine Materials-first search priority", () => {
  it("defaults generic spare-part questions and part numbers to materials", () => {
    const queries = [
      "bearing 6204",
      "123456",
      "وش رقم القطعة 12345",
      "وين موقع المضخة",
      "كم حبة فلتر زيت",
      "أريد تفاصيل الصمام",
      "SKF 6305-2RS",
    ];
    for (const q of queries) {
      expect(resolveSearchScope(q)).toBe("materials");
    }
  });

  it("switches to global scope only on explicit full-app phrasing", () => {
    const queries = [
      "ابحث في جميع الصفحات عن 12345",
      "ابحث في كامل النظام عن bearing",
      "أعطني كل المعلومات المتعلقة بهذه المادة 555",
      "بحث شامل عن فلتر",
      "search all pages for pump",
      "everything about 6204",
    ];
    for (const q of queries) {
      expect(resolveSearchScope(q)).toBe("global");
    }
  });

  it("routes explicit page requests directly to that single section", () => {
    const cases: [string, string][] = [
      ["ابحث في الإندنتات عن 55", "indents"],
      ["ابحث في الطلبات المحلية عن PO100", "local_orders"],
      ["ابحث في أرشيف الحركة عن 12345", "movements"],
      ["ابحث في حركة الأصناف HISTORY", "history"],
      ["ابحث في مركز الإشعارات", "notifications"],
      ["الأصناف المنتهية", "out_of_stock"],
      ["الأصناف التي لم تُصرف منذ 6 أشهر", "stagnant"],
      ["اقتراح صور للأصناف", "auto_images"],
      ["اعرض المستخدمين والصلاحيات", "users"],
    ];
    for (const [q, expected] of cases) {
      expect(resolveSearchScope(q)).toBe(expected);
    }
  });

  it("does not auto-expand when default materials search returns no matches", async () => {
    const localDb = await import("./local-db");
    const offlineSpy = vi.spyOn(localDb, "isOffline").mockReturnValue(true);
    const getTableSpy = vi.spyOn(localDb, "getTable").mockResolvedValue([]);
    try {
      const auth = makeAuth(["materials_view", "indents_view", "local_orders_view", "history_view"]);
      const res = await runAssistantQuery("قطعة غير موجودة XYZ999", auth);
      expect(res.section).toBe("materials");
      expect(res.sectionGroups).toBeUndefined();
      expect(res.cards).toHaveLength(0);
      expect(res.text).toContain("المواد");
      expect(res.text).toContain("هل تريد البحث في كامل التطبيق؟");
      expect(res.offerGlobalQuery).toContain("ابحث في كامل التطبيق عن");
      expect(getTableSpy).toHaveBeenCalledTimes(1);
      expect(getTableSpy).toHaveBeenCalledWith("materials");
    } finally {
      offlineSpy.mockRestore();
      getTableSpy.mockRestore();
    }
  });
});
