import { supabase as original } from "@/integrations/supabase/client";
import { getDepartmentScope } from "./department-scope";

const scopedTables = new Set(["materials", "orders", "indents", "material_orders", "local_orders", "stock_movements", "notifications", "stagnant_imports", "stagnant_movements", "stagnant_items_movements", "stagnant_access_logs", "material_image_embeddings", "sap_sync_logs"]);

/** Explicit filters prevent another device's department switch from polluting caches.
 * RLS is still the security boundary; this adapter never grants access. */
export const supabase: typeof original = new Proxy(original, {
  get(target, property, receiver) {
    if (property !== "from") return Reflect.get(target, property, receiver);
    return (table: string) => {
      const builder = (target as any).from(table);
      if (!scopedTables.has(table)) return builder;
      const scope = getDepartmentScope();
      if (!scope) throw new Error("لم يتم تحديد قسم المستخدم");
      const stamp = (value: any) => {
        if (Array.isArray(value)) return value.map(stamp);
        if (value.department_id && value.department_id !== scope.departmentId) throw new Error("لا يمكن نقل البيانات إلى قسم آخر");
        return { ...value, department_id: scope.departmentId };
      };
      return new Proxy(builder, {
        get(query, method) {
          const fn = Reflect.get(query, method);
          if (method === "select" || method === "update" || method === "delete") {
            return (...args: any[]) => fn.apply(query, args).eq("department_id", scope.departmentId);
          }
          if (method === "insert" || method === "upsert") {
            return (value: unknown, ...args: any[]) => fn.call(query, stamp(value), ...args);
          }
          return typeof fn === "function" ? fn.bind(query) : fn;
        },
      });
    };
  },
});