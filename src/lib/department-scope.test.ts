import { describe, expect, it } from "vitest";
import { canAdministerUser, departmentCacheKey } from "./department-scope";

describe("independent department workspaces", () => {
  it("never shares inventory snapshots between departments", () => {
    expect(departmentCacheKey("table:materials", { userId: "u", departmentId: "electricity" })).not.toBe(departmentCacheKey("table:materials", { userId: "u", departmentId: "mechanical" }));
  });
  it("never replays one user's queue as another user", () => {
    expect(departmentCacheKey("queue", { userId: "a", departmentId: "d" })).not.toBe(departmentCacheKey("queue", { userId: "b", departmentId: "d" }));
  });
  it("allows a responsible user to administer users in their department", () => {
    expect(canAdministerUser({ superAdmin: false, manager: true, ownDepartment: "d", targetDepartment: "d", targetSuperAdmin: false })).toBe(true);
  });
  it("forbids responsible users from administering another department", () => {
    expect(canAdministerUser({ superAdmin: false, manager: true, ownDepartment: "a", targetDepartment: "b", targetSuperAdmin: false })).toBe(false);
  });
  it("forbids a department manager from administering the general administrator", () => {
    expect(canAdministerUser({ superAdmin: false, manager: true, ownDepartment: "d", targetDepartment: "d", targetSuperAdmin: true })).toBe(false);
  });
});