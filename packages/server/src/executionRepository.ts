import { randomUUID } from "node:crypto";
import type {
  ExecutionNodeResult,
  ExecutionNodeStatus,
  ExecutionQuery,
  ExecutionRecord,
  ExecutionStatus,
  Page,
  WorkflowDag,
  OrgContext,
  RpaasAuthSession,
} from "@geniestudio/shared";
import {
  canTransitionExecutionStatus,
  canTransitionNodeStatus,
} from "@geniestudio/shared";
import { getDatabase } from "./applicationRepository";
import { buildScopeCondition } from "./auth/scope";

interface ExecutionHistoryRow {
  id: string;
  application_id: string;
  application_name: string;
  mode: ExecutionRecord["mode"];
  dag_snapshot: string;
  input_variables: string;
  status: ExecutionStatus;
  started_at: string | null;
  finished_at: string | null;
  duration_ms: number | null;
  error_message: string | null;
  error_node_id: string | null;
  triggered_by: ExecutionRecord["triggeredBy"];
  tenant_id: string | null;
  project_id: string | null;
  created_at: string;
}

interface ExecutionNodeResultRow {
  id: string;
  execution_id: string;
  node_id: string;
  node_type: string;
  node_label: string;
  status: ExecutionNodeResult["status"];
  inputs: string;
  outputs: string;
  error: string | null;
  started_at: string | null;
  finished_at: string | null;
  duration_ms: number | null;
  retry_count: number;
  max_retries: number;
  tenant_id: string | null;
  project_id: string | null;
}

export interface ExecutionEventInput {
  executionId: string;
  eventType: string;
  nodeId?: string | null;
  sequence?: number | null;
  timestamp: string;
  status?: string | null;
  level?: "info" | "warn" | "error" | null;
  message?: string | null;
  payload: unknown;
}

export interface NodeStatusUpdateInput {
  executionId: string;
  nodeId: string;
  nodeType: string;
  nodeLabel: string;
  status: ExecutionNodeStatus;
  inputs?: Record<string, unknown>;
  outputs?: Record<string, unknown>;
  error?: ExecutionNodeResult["error"];
  startedAt?: string | null;
  finishedAt?: string | null;
  durationMs?: number | null;
}

const emptyDag = (): WorkflowDag => ({
  version: 1,
  nodes: [],
  edges: [],
});

const now = (): string => new Date().toISOString();

const debugLog = (message: string, details?: unknown): void => {
  if (process.env.NODE_ENV !== "production") {
    console.debug(`[执行仓储] ${message}`, details ?? "");
  }
};

const parseJson = <T>(value: string | null, fallback: T): T => {
  if (!value) {
    return fallback;
  }
  try {
    return JSON.parse(value) as T;
  } catch (error) {
    debugLog("JSON 解析失败，使用默认值", error);
    return fallback;
  }
};

const stringifyJson = (value: unknown): string => JSON.stringify(value ?? {});

const mapExecution = (row: ExecutionHistoryRow): ExecutionRecord => ({
  id: row.id,
  applicationId: row.application_id,
  applicationName: row.application_name,
  mode: row.mode,
  dagSnapshot: parseJson<WorkflowDag>(row.dag_snapshot, emptyDag()),
  inputVariables: parseJson<Record<string, unknown>>(row.input_variables, {}),
  status: row.status,
  startedAt: row.started_at,
  finishedAt: row.finished_at,
  durationMs: row.duration_ms,
  errorMessage: row.error_message,
  errorNodeId: row.error_node_id,
  triggeredBy: row.triggered_by,
  tenantId: row.tenant_id,
  projectId: row.project_id,
  createdAt: row.created_at,
});

const mapNodeResult = (row: ExecutionNodeResultRow): ExecutionNodeResult => ({
  id: row.id,
  executionId: row.execution_id,
  nodeId: row.node_id,
  nodeType: row.node_type,
  nodeLabel: row.node_label,
  status: row.status,
  inputs: parseJson<Record<string, unknown>>(row.inputs, {}),
  outputs: parseJson<Record<string, unknown>>(row.outputs, {}),
  error: parseJson<ExecutionNodeResult["error"]>(row.error, null),
  startedAt: row.started_at,
  finishedAt: row.finished_at,
  durationMs: row.duration_ms,
  retryCount: row.retry_count,
  maxRetries: row.max_retries,
});

const getExecutionOwner = (executionId: string): OrgContext => {
  const row = getDatabase()
    .prepare("SELECT tenant_id, project_id FROM execution_history WHERE id = @executionId")
    .get({ executionId }) as { tenant_id: string | null; project_id: string | null } | undefined;
  if (!row) {
    throw new Error("执行记录不存在");
  }
  return { tenantId: row.tenant_id, projectId: row.project_id };
};

export class ExecutionRepository {
  upsertExecution(execution: ExecutionRecord, taskflowYaml?: string): void {
    const owner = {
      tenantId: execution.tenantId ?? null,
      projectId: execution.projectId ?? null,
    };
    const status = this.resolveExecutionStatus(execution.id, execution.status);
    getDatabase()
      .prepare(
        `
          INSERT INTO execution_history (
            id, application_id, application_name, mode, dag_snapshot,
            taskflow_yaml, input_variables, status, started_at, finished_at,
            duration_ms, error_message, error_node_id, triggered_by,
            tenant_id, project_id, created_at
          ) VALUES (
            @id, @applicationId, @applicationName, @mode, @dagSnapshot,
            COALESCE(@taskflowYaml, ''), @inputVariables, @status, @startedAt, @finishedAt,
            @durationMs, @errorMessage, @errorNodeId, @triggeredBy,
            @tenantId, @projectId, @createdAt
          )
          ON CONFLICT(id) DO UPDATE SET
            application_id = excluded.application_id,
            application_name = excluded.application_name,
            mode = excluded.mode,
            dag_snapshot = excluded.dag_snapshot,
            taskflow_yaml = CASE
              WHEN @taskflowYaml IS NULL THEN execution_history.taskflow_yaml
              ELSE excluded.taskflow_yaml
            END,
            input_variables = excluded.input_variables,
            status = excluded.status,
            started_at = COALESCE(excluded.started_at, execution_history.started_at),
            finished_at = COALESCE(excluded.finished_at, execution_history.finished_at),
            duration_ms = COALESCE(excluded.duration_ms, execution_history.duration_ms),
            error_message = COALESCE(excluded.error_message, execution_history.error_message),
            error_node_id = COALESCE(excluded.error_node_id, execution_history.error_node_id),
            triggered_by = excluded.triggered_by,
            created_at = excluded.created_at
        `,
      )
      .run({
        id: execution.id,
        applicationId: execution.applicationId,
        applicationName: execution.applicationName,
        mode: execution.mode,
        dagSnapshot: stringifyJson(execution.dagSnapshot),
        taskflowYaml: taskflowYaml ?? null,
        inputVariables: stringifyJson(execution.inputVariables),
        status,
        startedAt: execution.startedAt,
        finishedAt: execution.finishedAt,
        durationMs: execution.durationMs,
        errorMessage: execution.errorMessage,
        errorNodeId: execution.errorNodeId,
        triggeredBy: execution.triggeredBy,
        tenantId: owner.tenantId,
        projectId: owner.projectId,
        createdAt: execution.createdAt,
      });
  }

  updateStatus(params: {
    executionId: string;
    status: ExecutionStatus;
    startedAt?: string | null;
    finishedAt?: string | null;
    durationMs?: number | null;
    errorMessage?: string | null;
    errorNodeId?: string | null;
  }): void {
    const status = this.resolveExecutionStatus(params.executionId, params.status);
    getDatabase()
      .prepare(
        `
          UPDATE execution_history
          SET status = @status,
              started_at = COALESCE(@startedAt, started_at),
              finished_at = COALESCE(@finishedAt, finished_at),
              duration_ms = COALESCE(@durationMs, duration_ms),
              error_message = COALESCE(@errorMessage, error_message),
              error_node_id = COALESCE(@errorNodeId, error_node_id)
          WHERE id = @executionId
        `,
      )
      .run({
        executionId: params.executionId,
        status,
        startedAt: params.startedAt ?? null,
        finishedAt: params.finishedAt ?? null,
        durationMs: params.durationMs ?? null,
        errorMessage: params.errorMessage ?? null,
        errorNodeId: params.errorNodeId ?? null,
      });
  }

  initializeNodeResults(execution: ExecutionRecord): void {
    const transaction = getDatabase().transaction(() => {
      for (const node of execution.dagSnapshot.nodes) {
        this.upsertNodeResult({
          id: `${execution.id}:${node.id}`,
          executionId: execution.id,
          nodeId: node.id,
          nodeType: node.type,
          nodeLabel: node.displayName,
          status: "pending",
          inputs: node.params,
          outputs: {},
          error: null,
          startedAt: null,
          finishedAt: null,
          durationMs: null,
          retryCount: 0,
          maxRetries: 0,
        });
      }
    });

    transaction();
  }

  appendEvent(event: ExecutionEventInput): void {
    const owner = getExecutionOwner(event.executionId);
    getDatabase()
      .prepare(
        `
          INSERT INTO execution_events (
            id, execution_id, event_type, node_id, sequence, timestamp,
            status, level, message, payload, tenant_id, project_id, created_at
          ) VALUES (
            @id, @executionId, @eventType, @nodeId, @sequence, @timestamp,
            @status, @level, @message, @payload, @tenantId, @projectId, @createdAt
          )
        `,
      )
      .run({
        id: randomUUID(),
        executionId: event.executionId,
        eventType: event.eventType,
        nodeId: event.nodeId ?? null,
        sequence: event.sequence ?? null,
        timestamp: event.timestamp,
        status: event.status ?? null,
        level: event.level ?? null,
        message: event.message ?? null,
        payload: stringifyJson(event.payload),
        tenantId: owner.tenantId,
        projectId: owner.projectId,
        createdAt: now(),
      });
  }

  applyNodeStatus(update: NodeStatusUpdateInput): ExecutionNodeResult {
    const existing = this.getNodeResultByExecutionNode(update.executionId, update.nodeId);
    const current = existing
      ? mapNodeResult(existing)
      : {
          id: `${update.executionId}:${update.nodeId}`,
          executionId: update.executionId,
          nodeId: update.nodeId,
          nodeType: update.nodeType,
          nodeLabel: update.nodeLabel,
          status: "pending" as ExecutionNodeStatus,
          inputs: update.inputs ?? {},
          outputs: {},
          error: null,
          startedAt: null,
          finishedAt: null,
          durationMs: null,
          retryCount: 0,
          maxRetries: 0,
        };

    const nextStatus = canTransitionNodeStatus(current.status, update.status)
      ? update.status
      : current.status;
    const nextResult: ExecutionNodeResult = {
      ...current,
      status: nextStatus,
      nodeType: update.nodeType || current.nodeType,
      nodeLabel: update.nodeLabel || current.nodeLabel,
      inputs: update.inputs ?? current.inputs,
      outputs: update.outputs ? { ...current.outputs, ...update.outputs } : current.outputs,
      error: update.error === undefined ? current.error : update.error,
      startedAt: update.startedAt === undefined ? current.startedAt : update.startedAt,
      finishedAt: update.finishedAt === undefined ? current.finishedAt : update.finishedAt,
      durationMs: update.durationMs === undefined ? current.durationMs : update.durationMs,
    };

    this.upsertNodeResult(nextResult);
    return nextResult;
  }

  upsertNodeResult(nodeResult: ExecutionNodeResult): void {
    const owner = getExecutionOwner(nodeResult.executionId);
    const existingId = this.getNodeResultId(nodeResult.executionId, nodeResult.nodeId);
    getDatabase()
      .prepare(
        `
          INSERT INTO execution_node_results (
            id, execution_id, node_id, node_type, node_label, status,
            inputs, outputs, error, started_at, finished_at, duration_ms,
            retry_count, max_retries, tenant_id, project_id, created_at
          ) VALUES (
            @id, @executionId, @nodeId, @nodeType, @nodeLabel, @status,
            @inputs, @outputs, @error, @startedAt, @finishedAt, @durationMs,
            @retryCount, @maxRetries, @tenantId, @projectId, @createdAt
          )
          ON CONFLICT(id) DO UPDATE SET
            execution_id = excluded.execution_id,
            node_id = excluded.node_id,
            node_type = excluded.node_type,
            node_label = excluded.node_label,
            status = excluded.status,
            inputs = excluded.inputs,
            outputs = excluded.outputs,
            error = excluded.error,
            started_at = excluded.started_at,
            finished_at = excluded.finished_at,
            duration_ms = excluded.duration_ms,
            retry_count = excluded.retry_count,
            max_retries = excluded.max_retries
        `,
      )
      .run({
        id: existingId ?? nodeResult.id,
        executionId: nodeResult.executionId,
        nodeId: nodeResult.nodeId,
        nodeType: nodeResult.nodeType,
        nodeLabel: nodeResult.nodeLabel,
        status: nodeResult.status,
        inputs: stringifyJson(nodeResult.inputs),
        outputs: stringifyJson(nodeResult.outputs),
        error: nodeResult.error ? stringifyJson(nodeResult.error) : null,
        startedAt: nodeResult.startedAt,
        finishedAt: nodeResult.finishedAt,
        durationMs: nodeResult.durationMs,
        retryCount: nodeResult.retryCount,
        maxRetries: nodeResult.maxRetries,
        tenantId: owner.tenantId,
        projectId: owner.projectId,
        createdAt: nodeResult.startedAt ?? nodeResult.finishedAt ?? now(),
      });
  }

  list(query: ExecutionQuery = {}, auth: RpaasAuthSession): Page<ExecutionRecord> {
    const scope = buildScopeCondition(auth);
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 20));
    const params: Record<string, unknown> = { ...scope.params };
    const where: string[] = [scope.sql];

    if (query.applicationId) {
      params.applicationId = query.applicationId;
      where.push("application_id = @applicationId");
    }

    if (query.status) {
      params.status = query.status;
      where.push("status = @status");
    }

    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const totalRow = getDatabase()
      .prepare(`SELECT COUNT(*) AS total FROM execution_history ${whereSql}`)
      .get(params) as { total: number };

    const rows = getDatabase()
      .prepare(
        `
          SELECT id, application_id, application_name, mode, dag_snapshot,
                 input_variables, status, started_at, finished_at, duration_ms,
                 error_message, error_node_id, triggered_by, tenant_id, project_id, created_at
          FROM execution_history
          ${whereSql}
          ORDER BY created_at DESC
          LIMIT @limit OFFSET @offset
        `,
      )
      .all({
        ...params,
        limit: pageSize,
        offset: (page - 1) * pageSize,
      }) as ExecutionHistoryRow[];

    return {
      items: rows.map(mapExecution),
      total: totalRow.total,
      page,
      pageSize,
    };
  }

  getById(executionId: string, auth: RpaasAuthSession): ExecutionRecord | null {
    const scope = buildScopeCondition(auth);
    const row = getDatabase()
      .prepare(
        `
          SELECT id, application_id, application_name, mode, dag_snapshot,
                 input_variables, status, started_at, finished_at, duration_ms,
                 error_message, error_node_id, triggered_by, tenant_id, project_id, created_at
          FROM execution_history
          WHERE id = @executionId AND ${scope.sql}
        `,
      )
      .get({ executionId, ...scope.params }) as ExecutionHistoryRow | undefined;

    return row ? mapExecution(row) : null;
  }

  getNodeResults(executionId: string, auth: RpaasAuthSession): ExecutionNodeResult[] {
    const scope = buildScopeCondition(auth);
    const rows = getDatabase()
      .prepare(
        `
          SELECT id, execution_id, node_id, node_type, node_label, status,
                 inputs, outputs, error, started_at, finished_at, duration_ms,
                 retry_count, max_retries
          FROM execution_node_results
          WHERE execution_id = @executionId AND ${scope.sql}
          ORDER BY created_at ASC
        `,
      )
      .all({ executionId, ...scope.params }) as ExecutionNodeResultRow[];

    return rows.map(mapNodeResult);
  }

  private resolveExecutionStatus(
    executionId: string,
    nextStatus: ExecutionStatus,
  ): ExecutionStatus {
    const currentStatus = this.getExecutionStatus(executionId);
    if (!currentStatus || canTransitionExecutionStatus(currentStatus, nextStatus)) {
      return nextStatus;
    }
    return currentStatus;
  }

  private getExecutionStatus(executionId: string): ExecutionStatus | null {
    const row = getDatabase()
      .prepare("SELECT status FROM execution_history WHERE id = @executionId")
      .get({ executionId }) as { status: ExecutionStatus } | undefined;

    return row?.status ?? null;
  }

  private getNodeResultId(executionId: string, nodeId: string): string | null {
    const row = getDatabase()
      .prepare(
        `
          SELECT id
          FROM execution_node_results
          WHERE execution_id = @executionId AND node_id = @nodeId
          ORDER BY created_at ASC
          LIMIT 1
        `,
      )
      .get({ executionId, nodeId }) as { id: string } | undefined;

    return row?.id ?? null;
  }

  private getNodeResultByExecutionNode(
    executionId: string,
    nodeId: string,
  ): ExecutionNodeResultRow | null {
    const row = getDatabase()
      .prepare(
        `
          SELECT id, execution_id, node_id, node_type, node_label, status,
                 inputs, outputs, error, started_at, finished_at, duration_ms,
                 retry_count, max_retries
          FROM execution_node_results
          WHERE execution_id = @executionId AND node_id = @nodeId
          ORDER BY created_at ASC
          LIMIT 1
        `,
      )
      .get({ executionId, nodeId }) as ExecutionNodeResultRow | undefined;

    return row ?? null;
  }

}

export const executionRepository = new ExecutionRepository();
