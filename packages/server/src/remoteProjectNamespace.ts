import { createHash } from "node:crypto";
import type { RpaasAuthSession, WorkflowDag } from "@geniestudio/shared";
import { AuthError } from "./auth/rpaasAuthService";

const PREFIX = "rpaas_";

export const remoteProjectPrefix = (auth: RpaasAuthSession): string => {
  if (auth.isPlatformAdmin) {
    return "";
  }
  if (!auth.tenantId || !auth.projectId) {
    throw new AuthError(409, "请先选择有效的租户和项目", "PROJECT_CONTEXT_REQUIRED");
  }
  const digest = createHash("sha256")
    .update(`${auth.tenantId}:${auth.projectId}`)
    .digest("hex")
    .slice(0, 24);
  return `${PREFIX}${digest}_`;
};

export const toRemoteProjectName = (
  auth: RpaasAuthSession,
  projectName: string,
): string => {
  const normalized = projectName.trim();
  if (!normalized) {
    throw new AuthError(400, "项目名不能为空", "VALIDATION_ERROR");
  }
  return `${remoteProjectPrefix(auth)}${normalized}`;
};

/** 将机器人端存储名转换回用户项目名；不属于当前项目的记录返回 null。 */
export const fromRemoteProjectName = (
  auth: RpaasAuthSession,
  storageName: string,
): string | null => {
  const prefix = remoteProjectPrefix(auth);
  if (!prefix) {
    return storageName;
  }
  return storageName.startsWith(prefix) ? storageName.slice(prefix.length) : null;
};

export const scopeProjectInput = <T extends { projectName: string }>(
  auth: RpaasAuthSession,
  input: T,
): T => ({
  ...input,
  projectName: toRemoteProjectName(auth, input.projectName),
});

export const presentProjectPayload = <T extends { projectName?: string }>(
  auth: RpaasAuthSession,
  payload: T,
): T => {
  if (!payload.projectName) {
    return payload;
  }
  const projectName = fromRemoteProjectName(auth, payload.projectName);
  if (projectName === null) {
    throw new AuthError(404, "项目不存在", "NOT_FOUND");
  }
  return { ...payload, projectName };
};

/** 只转换下发给 executor 的 DAG；本地保存和画布仍保留原项目名。 */
export const scopeWorkflowDagProjectNames = (
  auth: RpaasAuthSession,
  dag: WorkflowDag,
): WorkflowDag => ({
  ...dag,
  nodes: dag.nodes.map((node) => {
    if (node.type !== "action.qr_pose_skill") {
      return node;
    }
    const rawProjectName = node.params.project_name;
    if (typeof rawProjectName !== "string") {
      return node;
    }
    return {
      ...node,
      params: {
        ...node.params,
        project_name: toRemoteProjectName(auth, rawProjectName),
      },
    };
  }),
});
