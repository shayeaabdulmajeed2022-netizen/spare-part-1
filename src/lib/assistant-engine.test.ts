import { describe, expect, it } from "vitest";
import { getSuggestedPrompts, runAssistantQuery, type AssistantAuthContext } from "./assistant-engine";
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
