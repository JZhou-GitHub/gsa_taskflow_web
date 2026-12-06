import type { OrgContext, RpaasAuthSession } from "@geniestudio/shared";
import { AuthError } from "./rpaasAuthService";

export interface ScopeCondition {
  sql: string;
  params: Record<string, string>;
}

export const requireWriteOwner = (auth: RpaasAuthSession): OrgContext => {
  if (auth.isPlatformAdmin) {
    return { tenantId: null, projectId: null };
  }
  if (!auth.tenantId || !auth.projectId) {
    throw new AuthError(
      409,
      "请先选择有效的租户和项目后再执行此操作",
      "PROJECT_CONTEXT_REQUIRED",
    );
  }
  return { tenantId: auth.tenantId, projectId: auth.projectId };
};

/**
 * 生成仓储查询隔离条件。平台管理员可读取全部和未归属旧数据；
 * 公司管理员读取本租户；其他角色必须选择项目。
 */
export const buildScopeCondition = (
  auth: RpaasAuthSession,
  columns: { tenant: string; project: string } = { tenant: "tenant_id", project: "project_id" },
): ScopeCondition => {
  if (auth.isPlatformAdmin) {
    return { sql: "1 = 1", params: {} };
  }
  if (!auth.tenantId) {
    throw new AuthError(409, "请先选择有效的租户和项目", "PROJECT_CONTEXT_REQUIRED");
  }

  const params = { scopeTenantId: auth.tenantId };
  if (auth.isTenantAdmin && !auth.projectId) {
    return {
      sql: `${columns.tenant} = @scopeTenantId`,
      params,
    };
  }
  if (!auth.projectId) {
    throw new AuthError(409, "请先选择项目后再继续", "PROJECT_CONTEXT_REQUIRED");
  }
  return {
    sql: `${columns.tenant} = @scopeTenantId AND ${columns.project} = @scopeProjectId`,
    params: { ...params, scopeProjectId: auth.projectId },
  };
};

export const scopeIncludes = (
  auth: RpaasAuthSession,
  owner: OrgContext,
): boolean => {
  if (auth.isPlatformAdmin) {
    return true;
  }
  if (!auth.tenantId || auth.tenantId !== owner.tenantId) {
    return false;
  }
  if (auth.isTenantAdmin && !auth.projectId) {
    return true;
  }
  return Boolean(auth.projectId && auth.projectId === owner.projectId);
};
