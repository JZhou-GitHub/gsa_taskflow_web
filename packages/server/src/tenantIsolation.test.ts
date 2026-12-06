import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { ExecutionRecord, RpaasAuthSession } from "@geniestudio/shared";

const session = (tenantId: string, projectId: string): RpaasAuthSession => ({
  accountId: `${tenantId}-${projectId}`,
  tenantId,
  projectId,
  permissions: ["*"],
  isPlatformAdmin: false,
  isTenantAdmin: false,
  isProjectAdmin: false,
});

const platformSession: RpaasAuthSession = {
  accountId: "platform",
  tenantId: null,
  projectId: null,
  permissions: ["*"],
  isPlatformAdmin: true,
  isTenantAdmin: false,
  isProjectAdmin: false,
};

test("应用与执行数据按项目隔离，旧数据只对平台管理员可见", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gsa-tenant-test-"));
  process.env.DATA_DIR = dataDir;

  const { applicationRepository, getDatabase } = await import("./applicationRepository");
  const { executionRepository } = await import("./executionRepository");
  const authA = session("tenant-a", "project-a");
  const authB = session("tenant-b", "project-b");

  const appA = applicationRepository.add({ name: "app-a" }, authA);
  const appB = applicationRepository.add({ name: "app-b" }, authB);
  getDatabase().prepare(
    "INSERT INTO applications (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)",
  ).run("legacy-app", "legacy", new Date().toISOString(), new Date().toISOString());

  assert.equal(applicationRepository.list({}, authA).total, 1);
  assert.equal(applicationRepository.list({}, authB).total, 1);
  assert.equal(applicationRepository.getById(appA, authB), null);
  assert.equal(applicationRepository.getById("legacy-app", authA), null);
  assert.equal(applicationRepository.getById("legacy-app", platformSession)?.name, "legacy");
  assert.equal(applicationRepository.list({}, platformSession).total, 3);

  const execution: ExecutionRecord = {
    id: "execution-a",
    applicationId: appA,
    applicationName: "app-a",
    mode: "live",
    dagSnapshot: {
      version: 1,
      nodes: [{
        id: "node-a",
        type: "special.end",
        name: "special.end",
        displayName: "结束",
        category: "special",
        params: {},
        ui: { position: { x: 0, y: 0 } },
      }],
      edges: [],
    },
    inputVariables: {},
    status: "running",
    startedAt: new Date().toISOString(),
    finishedAt: null,
    durationMs: null,
    errorMessage: null,
    errorNodeId: null,
    triggeredBy: "manual",
    tenantId: authA.tenantId,
    projectId: authA.projectId,
    createdAt: new Date().toISOString(),
  };
  executionRepository.upsertExecution(execution, "start_node: 结束");
  executionRepository.initializeNodeResults(execution);
  executionRepository.appendEvent({
    executionId: execution.id,
    eventType: "test",
    timestamp: new Date().toISOString(),
    payload: { appB },
  });

  assert.equal(executionRepository.list({}, authA).total, 1);
  assert.equal(executionRepository.list({}, authB).total, 0);
  assert.equal(executionRepository.getNodeResults(execution.id, authA).length, 1);
  assert.equal(executionRepository.getNodeResults(execution.id, authB).length, 0);

  const nodeOwner = getDatabase().prepare(
    "SELECT tenant_id, project_id FROM execution_node_results WHERE execution_id = ?",
  ).get(execution.id) as { tenant_id: string; project_id: string };
  assert.deepEqual(nodeOwner, { tenant_id: "tenant-a", project_id: "project-a" });
  const eventOwner = getDatabase().prepare(
    "SELECT tenant_id, project_id FROM execution_events WHERE execution_id = ?",
  ).get(execution.id) as { tenant_id: string; project_id: string };
  assert.deepEqual(eventOwner, { tenant_id: "tenant-a", project_id: "project-a" });

  getDatabase().close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});
