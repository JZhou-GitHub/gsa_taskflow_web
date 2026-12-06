/** GSA 页面权限点，前后端共用。 */
export const GSA_PERMISSION_CODES = {
  applicationView: "gsa.application.list",
  sceneView: "gsa.scene.list",
  qrMappingView: "gsa.qrcode.build",
  pointRecordingView: "gsa.point.record",
} as const;

export type GsaPermissionCode =
  (typeof GSA_PERMISSION_CODES)[keyof typeof GSA_PERMISSION_CODES];

export const GSA_PORTAL = "orchestration" as const;

/** R-PAAS introspect 返回并经受信后端验证的会话上下文。 */
export interface RpaasAuthSession {
  accountId: string;
  tenantId: string | null;
  projectId: string | null;
  permissions: string[];
  isPlatformAdmin: boolean;
  isTenantAdmin: boolean;
  isProjectAdmin: boolean;
}

export interface OrgContext {
  tenantId: string | null;
  projectId: string | null;
}

export const hasGsaPermission = (
  session: Pick<
    RpaasAuthSession,
    "permissions" | "isPlatformAdmin" | "isTenantAdmin"
  > | null,
  permission?: string | null,
): boolean => {
  if (!permission) {
    return true;
  }
  if (!session) {
    return false;
  }
  if (session.isPlatformAdmin || session.isTenantAdmin) {
    return true;
  }
  return session.permissions.includes("*") || session.permissions.includes(permission);
};
