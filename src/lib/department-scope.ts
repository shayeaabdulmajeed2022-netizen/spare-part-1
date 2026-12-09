export const ELECTRICITY_DEPARTMENT = "00000000-0000-4000-8000-000000000001";
export type DepartmentScope = { userId: string; departmentId: string };
let activeScope: DepartmentScope | null = null;

/** Cache namespace only; authorisation is always enforced by Lovable Cloud. */
export function setDepartmentScope(scope: DepartmentScope | null) { activeScope = scope; }
export function getDepartmentScope() { return activeScope; }
export function departmentCacheKey(key: string, scope = activeScope): string {
  if (!scope) throw new Error("لم يتم تحديد قسم المستخدم");
  return `department:${scope.departmentId}:user:${scope.userId}:${key}`;
}

export function canAdministerUser(input: {
  superAdmin: boolean; manager: boolean; ownDepartment: string | null;
  targetDepartment: string | null; targetSuperAdmin: boolean;
}): boolean {
  return input.superAdmin || (input.manager && !input.targetSuperAdmin && !!input.ownDepartment && input.ownDepartment === input.targetDepartment);
}