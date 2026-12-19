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

  it("routes 'له طلب' / 'طلب' phrases to indents and drops unrelated note/PR noise", async () => {
    for (const q of [
      "له طلب GVP-16",
      "GVP-16 له طلب",
      "هل له طلب",
      "هل لها طلب ROTARY COLLECTOR",
      "طلب GVP-16",
      "مادة 1001 طلب",
      "عليه طلب 1001",
    ]) {
      expect(resolveSearchScope(q)).toBe("indents");
    }

    const localDb = await import("./local-db");
    const offlineSpy = vi.spyOn(localDb, "isOffline").mockReturnValue(true);
    const sampleIndents = [
      {
        id: 1,
        indent_no: "876",
        ordered_date: "2026-01-10",
        code: "1001",
        description: "GVP-16 valve",
        name_of_materials: "GVP-16 VALVE",
        quantity_no: 4,
        sp: null,
        pr: null,
        status: "Pending",
        note: null,
        images: [],
        baseline_qty: 0,
        supplied: false,
        created_at: "2026-01-10T00:00:00Z",
        updated_at: "2026-01-10T00:00:00Z",
      },
      {
        id: 2,
        indent_no: "999",
        ordered_date: "2026-01-11",
        code: "5555",
        description: "Unrelated gasket",
        name_of_materials: "RUBBER GASKET",
        quantity_no: 10,
        sp: null,
        pr: "PR-10015",
        status: "Pending",
        note: "not related to 1001 just same PR digits",
        images: [],
        baseline_qty: 0,
        supplied: false,
        created_at: "2026-01-11T00:00:00Z",
        updated_at: "2026-01-11T00:00:00Z",
      },
    ];
    const getTableSpy = vi.spyOn(localDb, "getTable").mockImplementation(async (table: string) => {
      if (table === "indents") return sampleIndents as never[];
      if (table === "materials") return [] as never[];
      return [] as never[];
    });

    try {
      const auth = makeAuth(["indents_view", "materials_view", "local_orders_view"]);

      // Direct code match keeps INDENT 876 and drops incidental PR/note match INDENT 999
      const res = await runAssistantQuery("له طلب 1001", auth);
      expect(res.section).toBe("indents");
      expect(res.cards).toHaveLength(1);
      expect(res.cards[0].title).toBe("INDENT 876");

      // Vague "له طلب" does not dump all indents
      const vague = await runAssistantQuery("له طلب", auth);
      expect(vague.section).toBe("indents");
      expect(vague.cards).toHaveLength(0);

      // Empty global search does not dump unrelated rows across all pages
      const emptyGlobal = await runAssistantQuery("ابحث في جميع الصفحات", auth);
      expect(emptyGlobal.section).toBe("global");
      expect(emptyGlobal.cards).toHaveLength(0);
    } finally {
      offlineSpy.mockRestore();
      getTableSpy.mockRestore();
    }
  });

  it("keeps materials strictly isolated and never shows indents/supply unless explicitly requested", async () => {
    expect(resolveSearchScope("1300002503")).toBe("materials");
    for (const q of [
      "1300002503 طلبه",
      "1300002503 مطلوب",
      "1300002503 طالبينه",
      "1300002503 له طلبات",
      "صفحة الإمداد",
      "الإمداد 1300002503",
    ]) {
      expect(resolveSearchScope(q)).toBe("indents");
    }

    const localDb = await import("./local-db");
    const offlineSpy = vi.spyOn(localDb, "isOffline").mockReturnValue(true);
    const sampleMaterials = [
      {
        id: 201,
        name: "TEST BEARING",
        material_number: "1300002503",
        location: "B-12",
        quantity: 2,
        manufacturer_number: "MFR-2503",
        description: "Bearing unit",
        images: [],
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      },
    ];
    const sampleIndents = [
      {
        id: 301,
        indent_no: "888",
        ordered_date: "2026-02-10",
        code: "1300002503",
        description: "Bearing replacement",
        name_of_materials: "TEST BEARING",
        quantity_no: 5,
        sp: null,
        pr: null,
        status: "Pending",
        note: null,
        images: [],
        baseline_qty: 0,
        supplied: false,
        created_at: "2026-02-10T00:00:00Z",
        updated_at: "2026-02-10T00:00:00Z",
      },
    ];
    const getTableSpy = vi.spyOn(localDb, "getTable").mockImplementation(async (table: string) => {
      if (table === "materials") return sampleMaterials as never[];
      if (table === "indents") return sampleIndents as never[];
      throw new Error(`Unexpected table queried: ${table}`);
    });

    try {
      const auth = makeAuth(["materials_view", "indents_view", "local_orders_view"]);
      const res = await runAssistantQuery("1300002503", auth);
      expect(res.section).toBe("materials");
      expect(res.sectionGroups).toBeUndefined();
      expect(res.cards).toHaveLength(1);
      expect(res.cards[0].title).toBe("TEST BEARING");
      expect(res.text).toContain("المواد");
      expect(res.text).not.toContain("إندنت");
      expect(res.text).not.toContain("الإمداد");
      expect((res.notes ?? []).join(" ")).not.toContain("إندنت");

      // Only queries materials — never touches indents or local_orders
      const queriedTables = getTableSpy.mock.calls.map((c) => c[0]);
      expect(queriedTables).toEqual(["materials"]);
    } finally {
      offlineSpy.mockRestore();
      getTableSpy.mockRestore();
    }
  });

  it("carries active part code across turns so follow-ups like 'هل في طلب' search that exact item", async () => {
    expect(resolveSearchScope("هل في طلب")).toBe("indents");
    expect(resolveSearchScope("هل في إندنت؟")).toBe("indents");
    expect(resolveSearchScope("في الإمداد؟")).toBe("indents");

    const localDb = await import("./local-db");
    const offlineSpy = vi.spyOn(localDb, "isOffline").mockReturnValue(true);
    const sampleMaterials = [
      {
        id: 201,
        name: "TEST BEARING",
        material_number: "1300002503",
        location: "B-12",
        quantity: 2,
        manufacturer_number: "MFR-2503",
        description: "Bearing unit",
        images: [],
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      },
    ];
    const sampleIndents = [
      {
        id: 301,
        indent_no: "888",
        ordered_date: "2026-02-10",
        code: "1300002503",
        description: "Bearing replacement",
        name_of_materials: "TEST BEARING",
        quantity_no: 5,
        sp: null,
        pr: null,
        status: "Pending",
        note: null,
        images: [],
        baseline_qty: 0,
        supplied: false,
        created_at: "2026-02-10T00:00:00Z",
        updated_at: "2026-02-10T00:00:00Z",
      },
      {
        id: 302,
        indent_no: "777",
        ordered_date: "2026-02-11",
        code: "5555555555",
        description: "Other part",
        name_of_materials: "OTHER VALVE",
        quantity_no: 1,
        sp: null,
        pr: null,
        status: "Pending",
        note: null,
        images: [],
        baseline_qty: 0,
        supplied: false,
        created_at: "2026-02-11T00:00:00Z",
        updated_at: "2026-02-11T00:00:00Z",
      },
      {
        id: 303,
        indent_no: "999",
        ordered_date: "2026-02-12",
        code: "9999999999",
        description: "Unlisted part indent",
        name_of_materials: "GHOST SEAL",
        quantity_no: 3,
        sp: null,
        pr: null,
        status: "Pending",
        note: null,
        images: [],
        baseline_qty: 0,
        supplied: false,
        created_at: "2026-02-12T00:00:00Z",
        updated_at: "2026-02-12T00:00:00Z",
      },
    ];
    const sampleLocalOrders = [
      {
        id: 401,
        purchase_order: "PO-100",
        purchase_requisition: "PR-100",
        material: "1300002503",
        linked_material_number: "1300002503",
        quantity_requested: 4,
        unit_of_measure: "EA",
        short_text: "TEST BEARING",
        manufacturer_part_no: "MFR-2503",
        total_value: 250,
        release_date: "2026-02-15",
        notes: null,
        created_by: null,
        created_at: "2026-02-15T00:00:00Z",
      },
    ];
    const getTableSpy = vi.spyOn(localDb, "getTable").mockImplementation(async (table: string) => {
      if (table === "materials") return sampleMaterials as never[];
      if (table === "indents") return sampleIndents as never[];
      if (table === "local_orders") return sampleLocalOrders as never[];
      return [] as never[];
    });

    try {
      const auth = makeAuth([
        "materials_view",
        "indents_view",
        "local_orders_view",
        "expired_items_view",
        "history_view",
        "movement_archive_view",
        "notifications_view",
      ]);

      // 1) Without prior context, vague "هل في طلب" asks user to specify a code/name
      const noCtx = await runAssistantQuery("هل في طلب", auth);
      expect(noCtx.section).toBe("indents");
      expect(noCtx.cards).toHaveLength(0);
      expect(noCtx.text).toContain("حدد اسم المادة أو رقم المادة");

      // 2) User searches material code first -> Materials ONLY + captures nextContext
      const step1 = await runAssistantQuery("1300002503", auth);
      expect(step1.section).toBe("materials");
      expect(step1.cards).toHaveLength(1);
      expect(step1.nextContext?.materialNumber).toBe("1300002503");

      // 3) User follows up with "هل في طلب" -> reuses 1300002503 inside indents ONLY
      getTableSpy.mockClear();
      const step2 = await runAssistantQuery("هل في طلب", auth, step1.nextContext);
      expect(step2.section).toBe("indents");
      expect(step2.contextApplied).toContain("1300002503");
      expect(step2.cards).toHaveLength(1);
      expect(step2.cards[0].title).toBe("INDENT 888");
      expect(getTableSpy.mock.calls.map((c) => c[0])).not.toContain("local_orders");

      // 4) Follow up in local orders -> reuses 1300002503
      const step3 = await runAssistantQuery("هل في طلب محلي؟", auth, step2.nextContext);
      expect(step3.section).toBe("local_orders");
      expect(step3.contextApplied).toContain("1300002503");
      expect(step3.cards).toHaveLength(1);
      expect(step3.cards[0].title).toBe("PO PO-100");

      // 5) Follow up "ابحث في كامل التطبيق" -> reuses 1300002503
      const step4 = await runAssistantQuery("ابحث في كامل التطبيق", auth, step3.nextContext);
      expect(step4.section).toBe("global");
      expect(step4.contextApplied).toContain("1300002503");
      expect((step4.sectionGroups ?? []).length).toBeGreaterThanOrEqual(2);

      // 6) Explicit list-all ignores context
      const allInd = await runAssistantQuery("اعرض جميع الإندنتات", auth, step1.nextContext);
      expect(allInd.section).toBe("indents");
      expect(allInd.contextApplied).toBeUndefined();
      expect(allInd.cards).toHaveLength(3);

      // 7) Unmatched material code is still remembered so follow-up "هل في طلب" finds its indent
      const missingMat = await runAssistantQuery("9999999999", auth, step1.nextContext);
      expect(missingMat.section).toBe("materials");
      expect(missingMat.cards).toHaveLength(0);
      expect(missingMat.nextContext?.lastTerm).toBe("9999999999");

      const ghostIndent = await runAssistantQuery("هل في طلب", auth, missingMat.nextContext);
      expect(ghostIndent.section).toBe("indents");
      expect(ghostIndent.cards).toHaveLength(1);
      expect(ghostIndent.cards[0].title).toBe("INDENT 999");
    } finally {
      offlineSpy.mockRestore();
      getTableSpy.mockRestore();
    }
  });
});

describe("assistant-engine all other pages consistency & context", () => {
  it("guards vague queries, drops noise, deduplicates, uses stagnant_items_movements, and carries context across all pages", async () => {
    const localDb = await import("./local-db");
    const offlineSpy = vi.spyOn(localDb, "isOffline").mockReturnValue(true);

    const sampleMaterials = [
      {
        id: 201,
        name: "TEST BEARING",
        material_number: "1300002503",
        location: "B-12",
        quantity: 0,
        manufacturer_number: "SKF-6205",
        description: "Deep groove bearing",
        images: [],
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      },
      {
        id: 202,
        name: "OTHER PUMP",
        material_number: "2200009999",
        location: "A-01",
        quantity: 5,
        manufacturer_number: "PUMP-X",
        description: "Pump",
        images: ["img1.jpg"],
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      },
    ];
    const sampleLocalOrders = [
      {
        id: 10,
        purchase_order: "PO-2503",
        purchase_requisition: "PR-10",
        material: "1300002503",
        linked_material_number: "1300002503",
        quantity_requested: 2,
        unit_of_measure: "EA",
        short_text: "TEST BEARING",
        manufacturer_part_no: "SKF-6205",
        total_value: 100,
        release_date: "2026-02-01",
        notes: null,
        created_by: null,
        created_at: "2026-02-01T00:00:00Z",
      },
      {
        id: 11,
        purchase_order: "PO-NOISE",
        purchase_requisition: "PR-11",
        material: "9999999999",
        linked_material_number: null,
        quantity_requested: 1,
        unit_of_measure: "EA",
        short_text: "UNRELATED",
        manufacturer_part_no: null,
        total_value: 50,
        release_date: "2026-02-02",
        notes: "casually mentioned 1300002503",
        created_by: null,
        created_at: "2026-02-02T00:00:00Z",
      },
    ];
    const sampleStagnantItems = [
      {
        id: 50,
        material_number: "1300002503",
        material_name: "TEST BEARING",
        posting_date: "2024-06-01",
        quantity: 6,
        amount: 600,
        import_year: 2024,
      },
      {
        id: 51,
        material_number: "1300002503",
        material_name: "TEST BEARING",
        posting_date: "2024-08-01",
        quantity: -2,
        amount: -200,
        import_year: 2024,
      },
    ];
    const sampleHistory = [
      {
        id: 60,
        material_number: "1300002503",
        material_name: "TEST BEARING",
        posting_date: "2026-02-05",
        quantity: -1,
        amount: -100,
      },
    ];
    const sampleStockMovements = [
      {
        id: 70,
        material_number: "1300002503",
        material_name: "TEST BEARING",
        quantity_before: 3,
        quantity_after: 2,
        change: -1,
        reason: "issue",
        reference: "REF-1",
        created_at: "2026-02-05T10:00:00Z",
      },
      // Exact duplicate row like movements.tsx guards against
      {
        id: 71,
        material_number: "1300002503",
        material_name: "TEST BEARING",
        quantity_before: 3,
        quantity_after: 2,
        change: -1,
        reason: "issue",
        reference: "REF-1",
        created_at: "2026-02-05T10:00:00Z",
      },
      // Noise row mentioning code only in reason
      {
        id: 72,
        material_number: "2200009999",
        material_name: "OTHER PUMP",
        quantity_before: 4,
        quantity_after: 5,
        change: 1,
        reason: "checked with 1300002503",
        reference: "REF-2",
        created_at: "2026-02-06T10:00:00Z",
      },
    ];
    const sampleNotifications = [
      {
        id: 80,
        type: "out_of_stock",
        title: "نفاد مادة",
        body: "وصلت الكمية إلى صفر",
        material_number: "1300002503",
        material_name: "TEST BEARING",
        actor: "system",
        read: false,
        created_at: "2026-02-10T09:00:00Z",
      },
      {
        id: 81,
        type: "out_of_stock",
        title: "نفاد مادة أخرى",
        body: "مرتبطة بـ 1300002503",
        material_number: "2200009999",
        material_name: "OTHER PUMP",
        actor: "system",
        read: false,
        created_at: "2026-02-11T09:00:00Z",
      },
    ];

    const getTableSpy = vi.spyOn(localDb, "getTable").mockImplementation(async (table: string) => {
      if (table === "materials") return sampleMaterials as never[];
      if (table === "local_orders") return sampleLocalOrders as never[];
      if (table === "stagnant_items_movements") return sampleStagnantItems as never[];
      if (table === "stagnant_movements") return sampleHistory as never[];
      if (table === "stock_movements") return sampleStockMovements as never[];
      if (table === "notifications") return sampleNotifications as never[];
      return [] as never[];
    });

    try {
      const auth = makeAuth([
        "materials_view",
        "local_orders_view",
        "expired_items_view",
        "unissued_items_view",
        "history_view",
        "movement_archive_view",
        "notifications_view",
        "image_suggestions_view",
      ]);

      // Vague local_orders & history queries without context prompt instead of dumping rows
      expect((await runAssistantQuery("هل في طلب محلي؟", auth)).cards).toHaveLength(0);
      expect((await runAssistantQuery("هل له حركة؟", auth)).cards).toHaveLength(0);

      // Start with material code
      const mat = await runAssistantQuery("1300002503", auth);
      const ctx = mat.nextContext;
      expect(ctx?.materialNumber).toBe("1300002503");

      // Local orders follow-up drops notes-only noise
      const lo = await runAssistantQuery("هل في طلب محلي؟", auth, ctx);
      expect(lo.section).toBe("local_orders");
      expect(lo.contextApplied).toContain("1300002503");
      expect(lo.cards).toHaveLength(1);
      expect(lo.cards[0].title).toBe("PO PO-2503");

      // Out-of-stock follow-up
      const oos = await runAssistantQuery("هل هو منتهي؟", auth, ctx);
      expect(oos.section).toBe("out_of_stock");
      expect(oos.contextApplied).toContain("1300002503");
      expect(oos.cards).toHaveLength(1);

      // Stagnant queries stagnant_items_movements (NOT stagnant_movements) and aggregates remainingQty = 4
      getTableSpy.mockClear();
      const stag = await runAssistantQuery("هل هو راكد؟", auth, ctx);
      expect(stag.section).toBe("stagnant");
      expect(stag.contextApplied).toContain("1300002503");
      expect(stag.cards).toHaveLength(1);
      expect(stag.cards[0].fields.find((f) => f.label === "المتبقي")?.value).toBe("4");
      expect(getTableSpy.mock.calls.map((c) => c[0])).toContain("stagnant_items_movements");
      expect(getTableSpy.mock.calls.map((c) => c[0])).not.toContain("stagnant_movements");

      // History follow-up
      const hist = await runAssistantQuery("حركته", auth, ctx);
      expect(hist.section).toBe("history");
      expect(hist.contextApplied).toContain("1300002503");
      expect(hist.cards).toHaveLength(1);

      // Movement archive follow-up deduplicates duplicate rows AND drops reason-only noise
      const mov = await runAssistantQuery("في الأرشيف؟", auth, ctx);
      expect(mov.section).toBe("movements");
      expect(mov.contextApplied).toContain("1300002503");
      expect(mov.cards).toHaveLength(1);

      // Notifications follow-up with wantOut STILL reuses context and drops body-only noise
      const notif = await runAssistantQuery("هل في إشعار نفاد؟", auth, ctx);
      expect(notif.section).toBe("notifications");
      expect(notif.contextApplied).toContain("1300002503");
      expect(notif.cards).toHaveLength(1);
      expect(notif.cards[0].fields.find((f) => f.label === "رقم المادة")?.value).toBe("1300002503");

      // Broad notifications list still returns ALL out-of-stock notifications
      const allNotif = await runAssistantQuery("إشعارات نفاد الكميات", auth, ctx);
      expect(allNotif.section).toBe("notifications");
      expect(allNotif.contextApplied).toBeUndefined();
      expect(allNotif.cards).toHaveLength(2);

      // Auto images follow-up
      const img = await runAssistantQuery("هل له صورة؟", auth, ctx);
      expect(img.section).toBe("auto_images");
      expect(img.contextApplied).toContain("1300002503");
      expect(img.text).toContain("بدون صور");
    } finally {
      offlineSpy.mockRestore();
      getTableSpy.mockRestore();
    }
  });
});
