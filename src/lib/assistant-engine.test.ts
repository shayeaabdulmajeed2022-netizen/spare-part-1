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

describe("assistant-engine Indents search fix", () => {
  it("routes all natural Arabic indent & general order questions to indents, not local_orders", () => {
    const indentQueries = [
      "هل يوجد طلب للمادة GVP-16؟",
      "هل طلبنا هذه القطعة؟",
      "هل يوجد إندنت لهذه المادة؟",
      "هل سبق طلب هذه المادة؟",
      "هل توجد مادة ضمن الإندنتات؟",
      "اعرض الإندنتات",
      "اعرض جميع الإندنتات.",
      "ابحث عن إندنت رقم 876",
      "ابحث عن INDENT 876.",
      "اعرض الإندنتات Pending.",
      "ما الإندنتات التي تم تحويلها إلى التوريد؟",
      "هل يوجد إندنت للمادة ROTARY COLLECTOR؟",
      "إندنت رقم 876 PR 500",
    ];
    for (const q of indentQueries) {
      expect(resolveSearchScope(q)).toBe("indents");
    }

    // Explicit local order phrases still route to local_orders
    expect(resolveSearchScope("هل يوجد طلب محلي للمادة GVP-16؟")).toBe("local_orders");
    expect(resolveSearchScope("ابحث في الطلبات المحلية عن PO100")).toBe("local_orders");
    expect(resolveSearchScope("أوامر الشراء PO 500")).toBe("local_orders");
  });

  it("answers all 7 requested indent test queries accurately from indents table without touching local_orders", async () => {
    const localDb = await import("./local-db");
    const offlineSpy = vi.spyOn(localDb, "isOffline").mockReturnValue(true);

    const sampleIndents = [
      {
        id: 1,
        indent_no: "876",
        ordered_date: "2026-01-10",
        code: "1001",
        description: "GVP-16 seal kit",
        name_of_materials: "GVP-16 VALVE",
        quantity_no: 4,
        sp: "SP1",
        pr: "PR1",
        status: "Pending",
        note: null,
        images: ["https://example.com/ind-876.jpg"],
        baseline_qty: 2,
        supplied: false,
        created_at: "2026-01-10T00:00:00Z",
        updated_at: "2026-01-10T00:00:00Z",
      },
      {
        id: 2,
        indent_no: "877",
        ordered_date: "2026-01-12",
        code: "1001",
        description: "Second indent for same GVP-16",
        name_of_materials: "GVP-16 VALVE",
        quantity_no: 2,
        sp: "SP1",
        pr: "PR2",
        status: "تم التحويل إلى التوريد",
        note: "Converted",
        images: [],
        baseline_qty: 2,
        supplied: true,
        supplied_qty: 2,
        actual_qty: 4,
        supply_status: "complete",
        converted_at: "2026-01-15T00:00:00Z",
        created_at: "2026-01-12T00:00:00Z",
        updated_at: "2026-01-15T00:00:00Z",
      },
      {
        id: 3,
        indent_no: "900",
        ordered_date: "2026-02-01",
        code: "2002",
        description: "Assembly unit",
        name_of_materials: "ROTARY COLLECTOR",
        quantity_no: 1,
        sp: "SP2",
        pr: null,
        status: "Pending",
        note: null,
        images: [],
        baseline_qty: 0,
        supplied: false,
        created_at: "2026-02-01T00:00:00Z",
        updated_at: "2026-02-01T00:00:00Z",
      },
    ];
    const sampleMaterials = [
      {
        id: 11,
        name: "GVP-16 VALVE",
        material_number: "1001",
        location: "A1",
        quantity: 3,
        manufacturer_number: "GVP-16",
        description: "Valve desc",
        images: ["https://example.com/mat-1001.jpg"],
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-20T00:00:00Z",
      },
      {
        id: 12,
        name: "GVP-16 VALVE",
        material_number: "1001",
        location: "A2",
        quantity: 1,
        manufacturer_number: "GVP-16",
        description: "Valve desc",
        images: [],
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-21T00:00:00Z",
      },
    ];

    const getTableSpy = vi.spyOn(localDb, "getTable").mockImplementation(async (table: string) => {
      if (table === "indents") return sampleIndents as never[];
      if (table === "materials") return sampleMaterials as never[];
      throw new Error(`Unexpected table queried: ${table}`);
    });

    try {
      const auth = makeAuth(["indents_view", "materials_view", "local_orders_view"]);

      // 1. Both indents for GVP-16 returned separately (no merge, no duplicate), qty summed (3+1=4)
      const q1 = await runAssistantQuery("هل يوجد طلب للمادة GVP-16؟", auth);
      expect(q1.section).toBe("indents");
      expect(q1.cards).toHaveLength(2);
      const ids1 = q1.cards.map((c) => c.title).sort();
      expect(ids1).toEqual(["INDENT 876", "INDENT 877"]);
      const c876 = q1.cards.find((c) => c.title === "INDENT 876")!;
      expect(c876.image).toBe("https://example.com/ind-876.jpg");
      const fields876 = Object.fromEntries(c876.fields.map((f) => [f.label, f.value]));
      expect(fields876["رقم الإندنت (INDENT)"]).toBe("876");
      expect(fields876["CODE"]).toBe("1001");
      expect(fields876["اسم المادة"]).toBe("GVP-16 VALVE");
      expect(fields876["الحالة"]).toBe("Pending");
      expect(fields876["الكمية المطلوبة"]).toBe("4");
      expect(fields876["الكمية الفعلية الآن"]).toBe("4"); // summed 3 + 1
      expect(fields876["الكمية المورّدة"]).toBe("2"); // 4 - baseline 2

      // 2. ROTARY COLLECTOR
      const q2 = await runAssistantQuery("هل يوجد إندنت للمادة ROTARY COLLECTOR؟", auth);
      expect(q2.section).toBe("indents");
      expect(q2.cards).toHaveLength(1);
      expect(q2.cards[0].title).toBe("INDENT 900");

      // 3. All indents
      const q3 = await runAssistantQuery("اعرض جميع الإندنتات.", auth);
      expect(q3.section).toBe("indents");
      expect(q3.cards).toHaveLength(3);

      // 4. Exact INDENT 876
      const q4 = await runAssistantQuery("ابحث عن INDENT 876.", auth);
      expect(q4.section).toBe("indents");
      expect(q4.cards).toHaveLength(1);
      expect(q4.cards[0].title).toBe("INDENT 876");

      // 5. Pending indents
      const q5 = await runAssistantQuery("اعرض الإندنتات Pending.", auth);
      expect(q5.section).toBe("indents");
      expect(q5.cards).toHaveLength(2);
      expect(q5.cards.every((c) => c.fields.some((f) => f.label === "الحالة" && f.value === "Pending"))).toBe(true);

      // 6. Converted to supply indents
      const q6 = await runAssistantQuery("ما الإندنتات التي تم تحويلها إلى التوريد؟", auth);
      expect(q6.section).toBe("indents");
      expect(q6.cards).toHaveLength(1);
      expect(q6.cards[0].title).toBe("INDENT 877");

      // 7. Vague question with no material specified does NOT dump all indents
      const q7 = await runAssistantQuery("هل يوجد إندنت لهذه المادة؟", auth);
      expect(q7.section).toBe("indents");
      expect(q7.cards).toHaveLength(0);

      // Missing material returns exact required Arabic message
      const qMissing = await runAssistantQuery("هل يوجد طلب للمادة NO-SUCH-PART-999؟", auth);
      expect(qMissing.section).toBe("indents");
      expect(qMissing.cards).toHaveLength(0);
      expect(qMissing.text).toBe("لا يوجد إندنت مسجل لهذه المادة في صفحة الإندنتات.");

      // Ensure local_orders table was NEVER queried
      const queriedTables = getTableSpy.mock.calls.map((c) => c[0]);
      expect(queriedTables).not.toContain("local_orders");
    } finally {
      offlineSpy.mockRestore();
      getTableSpy.mockRestore();
    }
  });
});
