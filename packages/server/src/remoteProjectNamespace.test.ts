import assert from "node:assert/strict";
import { test } from "node:test";
import type { RpaasAuthSession, WorkflowDag } from "@geniestudio/shared";
import {
  fromRemoteProjectName,
  scopeWorkflowDagProjectNames,
  toRemoteProjectName,
} from "./remoteProjectNamespace";

const projectSession: RpaasAuthSession = {
  accountId: "user-a",
  tenantId: "tenant-a",
  projectId: "project-a",
  permissions: [],
  isPlatformAdmin: false,
  isTenantAdmin: false,
  isProjectAdmin: false,
};

const platformSession: RpaasAuthSession = {
  ...projectSession,
  tenantId: null,
  projectId: null,
  isPlatformAdmin: true,
};

test("机器人端项目名按租户项目隔离并可逆展示", () => {
  const storageName = toRemoteProjectName(projectSession, "demo-map");
  assert.match(storageName, /^rpaas_[a-f0-9]{24}_demo-map$/);
  assert.equal(fromRemoteProjectName(projectSession, storageName), "demo-map");
  assert.equal(fromRemoteProjectName(projectSession, "rpaas_other_demo-map"), null);

  assert.equal(toRemoteProjectName(platformSession, "legacy-map"), "legacy-map");
  assert.equal(fromRemoteProjectName(platformSession, storageName), storageName);
});

test("工作流只转换二维码定位节点，且不修改原始 DAG", () => {
  const dag: WorkflowDag = {
    version: 1,
    nodes: [
      {
        id: "qr-1",
        type: "action.qr_pose_skill",
        name: "action.qr_pose_skill",
        displayName: "二维码定位1",
        category: "action",
        params: { project_name: "demo-map", robot_serial: "robot-1" },
        ui: { position: { x: 0, y: 0 } },
      },
      {
        id: "end-1",
        type: "special.end",
        name: "special.end",
        displayName: "结束",
        category: "special",
        params: {},
        ui: { position: { x: 0, y: 0 } },
      },
    ],
    edges: [],
  };
  const scoped = scopeWorkflowDagProjectNames(projectSession, dag);
  assert.equal(dag.nodes[0].params.project_name, "demo-map");
  assert.match(String(scoped.nodes[0].params.project_name), /^rpaas_/);
  assert.equal(scoped.nodes[0].params.robot_serial, "robot-1");
  assert.equal(scoped.nodes[1].type, "special.end");
});
