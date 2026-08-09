import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";

const permissionList = z.array(z.string().min(1).max(64)).max(64);

const createSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(6).max(128),
  username: z.string().trim().min(2).max(50),
  fullName: z.string().trim().max(120).optional().default(""),
  permissions: permissionList.default([]),
});

const permsSchema = z.object({
  userId: z.string().uuid(),
  permissions: permissionList,
});

const userIdSchema = z.object({ userId: z.string().uuid() });

const passwordSchema = z.object({
  userId: z.string().uuid(),
  password: z.string().min(6).max(128),
});

async function assertSuperAdmin(context: { supabase: any; userId: string }) {
  const { data, error } = await context.supabase.rpc("is_super_admin", { _user_id: context.userId });
  if (error || data !== true) throw new Error("ليس لديك صلاحية لإدارة المستخدمين");
}

export const listAppUsers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertSuperAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: profiles, error } = await supabaseAdmin
      .from("profiles")
      .select("id, username, email, full_name, is_super_admin, created_at")
      .order("created_at", { ascending: true });
    if (error) throw new Error(error.message);
    const { data: perms, error: permErr } = await supabaseAdmin
      .from("user_permissions")
      .select("user_id, permission");
    if (permErr) throw new Error(permErr.message);
    return (profiles ?? []).map((p) => ({
      ...p,
      permissions: (perms ?? []).filter((x) => x.user_id === p.id).map((x) => x.permission),
    }));
  });

export const createAppUser = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => createSchema.parse(input))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }) => {
    await assertSuperAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: created, error } = await supabaseAdmin.auth.admin.createUser({
      email: data.email,
      password: data.password,
      email_confirm: true,
      user_metadata: { username: data.username },
    });
    if (error || !created.user) throw new Error(error?.message ?? "تعذر إنشاء المستخدم");

    const { error: profErr } = await supabaseAdmin.from("profiles").insert({
      id: created.user.id,
      username: data.username,
      email: data.email,
      full_name: data.fullName || null,
    });
    if (profErr) {
      await supabaseAdmin.auth.admin.deleteUser(created.user.id);
      throw new Error(profErr.message);
    }
    if (data.permissions.length) {
      const { error: permErr } = await supabaseAdmin
        .from("user_permissions")
        .insert(data.permissions.map((permission) => ({ user_id: created.user!.id, permission })));
      if (permErr) throw new Error(permErr.message);
    }
    return { id: created.user.id };
  });

export const setUserPermissions = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => permsSchema.parse(input))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }) => {
    await assertSuperAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: target } = await supabaseAdmin
      .from("profiles")
      .select("is_super_admin")
      .eq("id", data.userId)
      .maybeSingle();
    if (target?.is_super_admin) throw new Error("لا يمكن تعديل صلاحيات المدير الأعلى");

    await supabaseAdmin.from("user_permissions").delete().eq("user_id", data.userId);
    if (data.permissions.length) {
      const { error } = await supabaseAdmin
        .from("user_permissions")
        .insert(data.permissions.map((permission) => ({ user_id: data.userId, permission })));
      if (error) throw new Error(error.message);
    }
    return { ok: true };
  });

export const deleteAppUser = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => userIdSchema.parse(input))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }) => {
    await assertSuperAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: target } = await supabaseAdmin
      .from("profiles")
      .select("is_super_admin")
      .eq("id", data.userId)
      .maybeSingle();
    if (target?.is_super_admin) throw new Error("لا يمكن حذف المدير الأعلى");
    const { error } = await supabaseAdmin.auth.admin.deleteUser(data.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const resetUserPassword = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => passwordSchema.parse(input))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }) => {
    await assertSuperAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.auth.admin.updateUserById(data.userId, {
      password: data.password,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });
