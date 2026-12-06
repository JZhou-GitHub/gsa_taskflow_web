import type { WorkflowDag } from "../workflow/types.js";

// 执行历史记录客户端下发 taskflow 后收到的 executor 状态回传。
export type ExecutionStatus =
  | "pending"
  | "running"
  | "completed"
  | "partial"
  | "failed"
  | "stopped"
  | "stop_unconfirmed"
  | "timeout";

export type ExecutionNodeStatus =
  | "pending"
  | "queued"
  | "running"
  | "success"
  | "failed"
  | "skipped"
  | "timeout";

export interface ExecutionRecord {
  id: string;
  applicationId: string;
  applicationName: string;
  mode: "live";
  dagSnapshot: WorkflowDag;
  inputVariables: Record<string, unknown>;
  status: ExecutionStatus;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  errorMessage: string | null;
  errorNodeId: string | null;
  triggeredBy: "manual" | "schedule" | "api";
  tenantId?: string | null;
  projectId?: string | null;
  createdAt: string;
}

export interface ExecutionNodeResult {
  id: string;
  executionId: string;
  nodeId: string;
  nodeType: string;
  nodeLabel: string;
  status: ExecutionNodeStatus;
  inputs: Record<string, unknown>;
  outputs: Record<string, unknown>;
  error: { type: string; message: string; traceback: string } | null;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  retryCount: number;
  maxRetries: number;
}

export interface ExecutionQuery {
  applicationId?: string;
  status?: ExecutionStatus;
  page?: number;
  pageSize?: number;
}

export interface ExecuteWorkflowInput {
  applicationId: string;
  mode: "live";
  dag?: WorkflowDag;
  inputVariables?: Record<string, unknown>;
}

export interface ExecuteWorkflowNodeInput {
  applicationId: string;
  mode: "live";
  dag: WorkflowDag;
  nodeId: string;
  inputVariables?: Record<string, unknown>;
}

export interface StopWorkflowInput {
  executionId: string;
}

export type ProgressEventType =
  | "execution_started"
  | "node_start"
  | "node_end"
  | "node_error"
  | "flow_branch"
  | "log"
  | "execution_complete"
  | "execution_stopped"
  | "execution_stop_unconfirmed";

export interface ProgressEvent {
  executionId: string;
  timestamp: string;
  type: ProgressEventType;
  nodeId?: string;
  data?: Record<string, unknown>;
}
