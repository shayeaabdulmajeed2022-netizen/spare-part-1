import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { isPermissionKey } from "./permissions";
import { canAdministerUser } from "./department-scope";

const permissionList = z.array(z.string().refine(isPermissionKey)).max(64);
const createSchema = z.object({
  email: z.string().trim().email().max(255), password: z.string().min(6).max(128),
  username: z.string().trim().min(2).max(50), fullName: z.string().trim().max(120).optional().default(""),
  permissions: permissionList.default([]), departmentId: z.string().uuid(), role: z.enum(["member", "manager"]).default("member"),
});
const permsSchema = z.object({ userId: z.string().uuid(), permissions: permissionList });
const userIdSchema = z.object({ userId: z.string().uuid() });
const passwordSchema = z.object({ userId: z.string().uuid(), password: z.string().min(6).max(128) });

async function administrator(context: { supabase: any; userId: string }) {
  const { data: superAdmin, error } = await context.supabase.rpc("is_super_admin", { _user_id: context.userId });
  if (error) throw new Error("تعذر التحقق من الصلاحيات");
  const { data: membership } = await context.supabase.from("department_members").select("department_id,role").eq("user_id", context.userId).maybeSingle();
  const manager = membership?.role === "manager";
  if (!superAdmin && !manager) throw new Error("إدارة المستخدمين متاحة للمشرف العام ومسؤول القسم فقط");
  return { superAdmin: superAdmin === true, manager, ownDepartment: membership?.department_id ?? null, userId: context.userId, db: context.supabase };
}

async function checkTarget(actor: Awaited<ReturnType<typeof administrator>>, userId: string) {
  const { data: targetSuperAdmin, error } = await actor.db.rpc("is_super_admin", { _user_id: userId });
  if (error) throw new Error("تعذر التحقق من المستخدم");
  const { data: membership } = await actor.db.from("department_members").select("department_id,role").eq("user_id", userId).maybeSingle();
  if (!canAdministerUser({ ...actor, targetDepartment: membership?.department_id ?? null, targetSuperAdmin: targetSuperAdmin === true })) throw new Error("لا يمكنك إدارة مستخدم من قسم آخر");
  if (targetSuperAdmin && !actor.superAdmin) throw new Error("لا يمكنك إدارة المشرف العام");
  return targetSuperAdmin === true;
}

async function checkDelegation(actor: Awaited<ReturnType<typeof administrator>>, permissions: string[]) {
  if (actor.superAdmin) return;
  const { data: own, error } = await actor.db.from("user_permissions").select("permission").eq("user_id", actor.userId);
  if (error) throw new Error("تعذر التحقق من الصلاحيات");
  const allowed = new Set((own ?? []).map((p: { permission: string }) => p.permission));
  if (permissions.some((p) => p === "users_manage" || p === "storage_manage" || !allowed.has(p))) throw new Error("يمكنك منح صلاحيات قسمك المتاحة لك فقط");
}

export const listAppUsers = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  const actor = await administrator(context);
  const { data: profiles, error } = await context.supabase.from("profiles").select("id,username,email,full_name,created_at").order("created_at");
  if (error) throw new Error("تعذر تحميل المستخدمين");
  const ids = (profiles ?? []).map((p) => p.id);
  if (!ids.length) return [];
  const { data: memberships } = await context.supabase.from("department_members").select("user_id,department_id,role").in("user_id", ids);
  const { data: permissions } = await context.supabase.from("user_permissions").select("user_id,permission").in("user_id", ids);
  const { data: roles } = await context.supabase.from("user_roles").select("user_id,role").in("user_id", ids);
  return (profiles ?? []).filter((p) => actor.superAdmin || memberships?.some((m) => m.user_id === p.id && m.department_id === actor.ownDepartment)).map((p) => {
    const member = memberships?.find((m) => m.user_id === p.id);
    return { ...p, is_super_admin: roles?.some((r) => r.user_id === p.id && r.role === "super_admin") ?? false, department_id: member?.department_id ?? null, department_role: member?.role ?? "member", permissions: (permissions ?? []).filter((x) => x.user_id === p.id).map((x) => x.permission) };
  });
});

export const createAppUser = createServerFn({ method: "POST" }).inputValidator((input: unknown) => createSchema.parse(input)).middleware([requireSupabaseAuth]).handler(async ({ data, context }) => {
  const actor = await administrator(context);
  if (!actor.superAdmin && (data.departmentId !== actor.ownDepartment || data.role !== "member")) throw new Error("يمكنك إضافة أعضاء إلى قسمك فقط");
  await checkDelegation(actor, data.permissions);
  const { data: dept } = await context.supabase.from("departments").select("id").eq("id", data.departmentId).maybeSingle();
  if (!dept) throw new Error("القسم غير متاح");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: created, error } = await supabaseAdmin.auth.admin.createUser({ email: data.email, password: data.password, email_confirm: true, user_metadata: { username: data.username } });
  if (error || !created.user) throw new Error(error?.message ?? "تعذر إنشاء المستخدم");
  const id = created.user.id;
  try {
    const { error: profileError } = await supabaseAdmin.from("profiles").insert({ id, username: data.username, email: data.email, full_name: data.fullName || null });
    if (profileError) throw profileError;
    const { error: memberError } = await supabaseAdmin.from("department_members").insert({ user_id: id, department_id: data.departmentId, role: data.role });
    if (memberError) throw memberError;
    if (data.permissions.length) {
      const { error: permissionError } = await supabaseAdmin.from("user_permissions").insert(data.permissions.map((permission) => ({ user_id: id, permission })));
      if (permissionError) throw permissionError;
    }
  } catch {
    await supabaseAdmin.auth.admin.deleteUser(id);
    throw new Error("تعذر حفظ المستخدم وقسمه؛ لم يتم إنشاء حساب ناقص");
  }
  return { id };
});

export const setUserPermissions = createServerFn({ method: "POST" }).inputValidator((input: unknown) => permsSchema.parse(input)).middleware([requireSupabaseAuth]).handler(async ({ data, context }) => {
  const actor = await administrator(context);
  if (await checkTarget(actor, data.userId)) throw new Error("لا يمكن تعديل صلاحيات المشرف العام");
  await checkDelegation(actor, data.permissions);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  // Add before removing so a failed insert never erases existing access.
  if (data.permissions.length) {
    const { error } = await supabaseAdmin.from("user_permissions").upsert(data.permissions.map((permission) => ({ user_id: data.userId, permission })), { onConflict: "user_id,permission" });
    if (error) throw new Error("تعذر حفظ الصلاحيات");
  }
  const { data: existing } = await supabaseAdmin.from("user_permissions").select("id,permission").eq("user_id", data.userId);
  const remove = (existing ?? []).filter((p) => !data.permissions.includes(p.permission)).map((p) => p.id);
  if (remove.length) {
    const { error } = await supabaseAdmin.from("user_permissions").delete().in("id", remove).eq("user_id", data.userId);
    if (error) throw new Error("تعذر إزالة الصلاحيات");
  }
  return { ok: true };
});

export const deleteAppUser = createServerFn({ method: "POST" }).inputValidator((input: unknown) => userIdSchema.parse(input)).middleware([requireSupabaseAuth]).handler(async ({ data, context }) => {
  const actor = await administrator(context);
  if (await checkTarget(actor, data.userId)) throw new Error("لا يمكن حذف المشرف العام");
  if (data.userId === context.userId) throw new Error("لا يمكنك حذف حسابك أثناء استخدامه");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin.auth.admin.deleteUser(data.userId);
  if (error) throw new Error("تعذر حذف المستخدم");
  return { ok: true };
});

export const resetUserPassword = createServerFn({ method: "POST" }).inputValidator((input: unknown) => passwordSchema.parse(input)).middleware([requireSupabaseAuth]).handler(async ({ data, context }) => {
  const actor = await administrator(context);
  await checkTarget(actor, data.userId);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin.auth.admin.updateUserById(data.userId, { password: data.password });
  if (error) throw new Error("تعذر تغيير كلمة المرور");
  return { ok: true };
});
