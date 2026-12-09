import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";

export const createDepartment = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => z.object({ name: z.string().trim().min(2).max(120) }).parse(input))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }) => {
    const { data: allowed, error } = await context.supabase.rpc("is_super_admin", { _user_id: context.userId });
    if (error || !allowed) throw new Error("إضافة الأقسام متاحة للمشرف العام فقط");
    // Creating a workspace never copies electricity inventory, orders, or history.
    const { data: row, error: saveError } = await context.supabase.from("departments").insert({ name: data.name }).select("id,name").single();
    if (saveError) throw new Error(saveError.code === "23505" ? "اسم القسم موجود بالفعل" : "تعذر إضافة القسم");
    return row;
  });

export const assignDepartmentUser = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => z.object({ userId: z.string().uuid(), departmentId: z.string().uuid(), role: z.enum(["manager", "member"]) }).parse(input))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }) => {
    const { data: allowed, error } = await context.supabase.rpc("is_super_admin", { _user_id: context.userId });
    if (error || !allowed) throw new Error("تعيين الأقسام ومسؤوليها متاح للمشرف العام فقط");
    const { data: targetAdmin } = await context.supabase.rpc("is_super_admin", { _user_id: data.userId });
    if (targetAdmin) throw new Error("المشرف العام يستطيع التنقل بين جميع الأقسام");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error: saveError } = await supabaseAdmin.from("department_members").upsert({ user_id: data.userId, department_id: data.departmentId, role: data.role });
    if (saveError) throw new Error("تعذر حفظ قسم المستخدم");
    return { ok: true };
  });