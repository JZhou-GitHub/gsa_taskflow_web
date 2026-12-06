/**
 * Taskflow 状态解析器——将 MQTT 消息中的原始 JSON 解析为类型化的状态结构。
 */

import type {
  ExecutionNodeStatus,
  ExecutionStatus,
  MqttEvent,
  ProgressEventType,
  WorkflowDag,
  WorkflowNode,
} from "@geniestudio/shared";
import {
  buildConfiguredTaskflowStatusTopic,
  getTaskflowStatusTopicFilter,
} from "./mqttTopicConfig";

/**
 * 解析后的子任务——对应执行器中单个 YAML taskflow node 的执行结果。
 */
export interface ParsedTaskflowSubTask {
  /** 节点 ID（从状态消息中提取） */
  nodeId?: string;
  /** 节点名称（从状态消息中提取） */
  nodeName?: string;
  /** 原始状态字符串 */
  state?: string;
  /** 归一化后的节点状态 */
  nodeStatus: ExecutionNodeStatus | null;
  /** 进度事件类型：节点开始/结束/错误/日志 */
  progressType: Extract<ProgressEventType, "node_start" | "node_end" | "node_error" | "log">;
  /** 错误信息 */
  errorMessage?: string;
  /** 开始时间（ISO 8601） */
  startedAt?: string | null;
  /** 结束时间（ISO 8601） */
  finishedAt?: string | null;
  /** 执行耗时（毫秒） */
  durationMs?: number | null;
  /** 收集的原始输出数据 */
  outputs: Record<string, unknown>;
  /** 原始子任务数据（保留未识别的字段，便于调试） */
  raw: Record<string, unknown>;
}

/**
 * 解析后的整体任务流状态——对应一次完整的 taskflow 执行。
 */
export interface ParsedTaskflowStatus {
  /** 执行器 aid */
  aid?: string;
  /** 应用 ID */
  applicationId?: string;
  /** 执行 ID */
  appExecutionId?: string;
  /** 原始任务状态字符串 */
  taskState?: string;
  /** 机器人停止确认状态，STOP_UNCONFIRMED 表示工作流已停但机器人停稳未确认 */
  stopState?: string;
  /** 是否已确认机器人停止 */
  robotStopConfirmed?: boolean;
  /** 归一化后的执行状态 */
  executionStatus: ExecutionStatus | null;
  /** 状态时间戳 */
  timestamp: string;
  /** 子任务列表 */
  subTasks: ParsedTaskflowSubTask[];
  /** 原始消息数据 */
  raw: unknown;
}

/**
 * 从 MQTT 事件中解析 taskflow 状态。
 *
 * 仅处理 type === "message" 的事件，非消息类型返回 null。
 * 解析流程：
 * 1. JSON.parse payload
 * 2. 提取顶层 data 字段（兼容 data 嵌套和扁平两种格式）
 * 3. 按优先级提取各字段（支持驼峰/下划线两种命名风格）
 * 4. 将 taskState 映射为标准 ExecutionStatus
 * 5. 解析 subTasks / sub_task 子任务列表
 *
 * @param event - MQTT 消息事件
 * @returns 解析后的状态对象，非消息事件或无法解析时返回 null
 */
export const parseTaskflowStatusEvent = (event: MqttEvent): ParsedTaskflowStatus | null => {
  if (event.type !== "message" || !event.topic || !event.payload) {
    return null;
  }

  const raw = parsePayload(event.payload);
  const root = asRecord(raw);
  if (!root) {
    return {
      aid: extractAidFromStatusTopic(event.topic),
      executionStatus: null,
      timestamp: event.receivedAt,
      subTasks: [],
      raw,
    };
  }

  // 兼容 data 嵌套：部分执行器的状态消息将业务字段包在 data 对象中
  const data = asRecord(root.data) ?? root;

  // 按优先级尝试多个 key——兼容驼峰和下划线两种命名风格
  const taskState = readString(data, ["task_state", "taskState", "state", "status"]);
  const cancelState = readString(data, ["cancel_state", "cancelState"]);
  const stopState = readString(data, ["stop_state", "stopState"]);
  const timestamp =
    toIsoTime(readNumber(data, ["timestamp_ms", "timestampMs", "ts_ms", "tsMs"])) ??
    readString(data, ["timestamp", "time", "updated_at", "updatedAt"]) ??
    event.receivedAt;

  return {
    aid: readString(data, ["aid", "aId"]) ?? extractAidFromStatusTopic(event.topic),
    applicationId: readString(data, ["app_id", "appId", "application_id", "applicationId"]),
    appExecutionId: readString(data, ["app_execution_id", "appExecutionId", "execution_id", "executionId"]),
    taskState,
    stopState,
    robotStopConfirmed: readBoolean(data, ["robot_stop_confirmed", "robotStopConfirmed"]),
    executionStatus: mapTaskflowExecutionStatus(taskState, cancelState, stopState),
    timestamp,
    subTasks: readSubTasks(data).map(parseSubTask),
    raw,
  };
};

/**
 * 将解析出的子任务匹配到 DAG 中的实际节点。
 *
 * 匹配规则（按优先级）：
 * 1. nodeId === node.id
 * 2. nodeName === node.displayName
 * 3. nodeName === node.name
 * 4. nodeName === node.type
 *
 * 用于在执行监控面板中将 executor 回传的状态关联到画布上的具体节点。
 *
 * @param dag     - 当前工作流 DAG
 * @param subTask - 解析出的子任务
 * @returns 匹配的 WorkflowNode，无匹配返回 null
 */
export const resolveStatusNode = (
  dag: WorkflowDag,
  subTask: ParsedTaskflowSubTask,
): WorkflowNode | null => {
  const candidates = [
    subTask.nodeId,
    subTask.nodeName,
  ]
    .filter((value): value is string => Boolean(value))
    .map((value) => value.trim())
    .filter(Boolean);

  for (const candidate of candidates) {
    const node = dag.nodes.find(
      (item) =>
        item.id === candidate ||
        item.displayName === candidate ||
        item.name === candidate ||
        item.type === candidate,
    );
    if (node) {
      return node;
    }
  }

  return null;
};

/**
 * MQTT topic 通配符匹配。
 *
 * 支持 MQTT 标准的单层通配符 "+" 和多层通配符 "#"：
 * - "+" 匹配任意单一层级（不能为空）
 * - "#" 匹配剩余所有层级（包括空）
 *
 * @param filter - 通配符过滤器（如 "gsa/self/+/status"）
 * @param topic  - 实际 topic
 * @returns 是否匹配
 */
export const topicMatches = (filter: string, topic: string): boolean => {
  const filterParts = filter.split("/");
  const topicParts = topic.split("/");

  for (let index = 0; index < filterParts.length; index += 1) {
    const filterPart = filterParts[index];
    const topicPart = topicParts[index];

    // "#" 匹配剩余所有
    if (filterPart === "#") {
      return true;
    }
    // "+" 匹配任意单一层（但不能为空）
    if (filterPart === "+") {
      if (topicPart === undefined) {
        return false;
      }
      continue;
    }
    // 精确匹配
    if (filterPart !== topicPart) {
      return false;
    }
  }

  // 层级数必须一致
  return filterParts.length === topicParts.length;
};

/**
 * 根据运行时参数构建 status topic。
 *
 * 优先级：
 * 1. 显式指定的 statusTopic
 * 2. 有 aid 时构建精确 topic `gsa/self/{aid}/status`
 * 3. 无 aid 时使用通配符过滤器 `gsa/self/+/status`
 */
export const buildTaskflowStatusTopic = (runtime: Record<string, unknown>): { topic: string; aid?: string } => {
  const explicitTopic = readString(runtime, ["statusTopic", "taskflowStatusTopic"]);
  if (explicitTopic) {
    return { topic: explicitTopic };
  }

  const aid = readString(runtime, ["aid", "statusAid", "taskflowAid"]);
  return aid ? { topic: buildConfiguredTaskflowStatusTopic(aid), aid } : { topic: getTaskflowStatusTopicFilter() };
};

// ====================== 子任务解析 ======================

/**
 * 解析单个子任务——从原始 JSON 对象中按优先级提取各字段。
 */
const parseSubTask = (rawSubTask: Record<string, unknown>): ParsedTaskflowSubTask => {
  const state = readString(rawSubTask, ["state", "status", "task_state", "taskState"]);
  const nodeStatus = mapNodeStatus(state);
  // 开始时间：优先毫秒时间戳 → ISO 字符串
  const startedAt = toIsoTime(readNumber(rawSubTask, ["start_ts_ms", "startTsMs", "started_at_ms", "startedAtMs"])) ??
    readString(rawSubTask, ["started_at", "startedAt", "start_time", "startTime"]) ??
    null;
  const finishedAt = toIsoTime(readNumber(rawSubTask, ["end_ts_ms", "endTsMs", "finished_at_ms", "finishedAtMs"])) ??
    readString(rawSubTask, ["finished_at", "finishedAt", "end_time", "endTime"]) ??
    null;

  return {
    nodeId: readString(rawSubTask, ["node_id", "nodeId", "id", "task_id", "taskId"]),
    nodeName: readString(rawSubTask, ["node_name", "nodeName", "name", "display_name", "displayName"]),
    state,
    nodeStatus,
    progressType: mapProgressType(nodeStatus),
    errorMessage: readString(rawSubTask, ["error_msg", "errorMsg", "error", "message"]),
    startedAt,
    finishedAt,
    durationMs: readNumber(rawSubTask, ["duration_ms", "durationMs", "cost_ms", "costMs"]) ?? null,
    outputs: collectOutputs(rawSubTask),
    raw: rawSubTask,
  };
};

/**
 * 从状态消息中提取子任务列表。
 *
 * 支持多种嵌套格式：
 * - sub_task / subTask / sub_tasks / subTasks — 直接子任务数组
 * - task.sub_task / task.subTask                — 包在 task 对象下
 * - status.sub_task / status.subTask            — 包在 status 对象下
 * - 如果消息本身包含 node_id + state 字段        — 视为单子任务的扁平消息
 */
const readSubTasks = (record: Record<string, unknown>): Record<string, unknown>[] => {
  // 按优先级尝试多种 key 路径
  const value =
    record.sub_task ??
    record.subTask ??
    record.sub_tasks ??
    record.subTasks ??
    asRecord(record.task)?.sub_task ??
    asRecord(record.task)?.subTask ??
    asRecord(record.status)?.sub_task ??
    asRecord(record.status)?.subTask;

  const normalized = normalizeRecordArray(value);
  if (normalized.length > 0) {
    return normalized;
  }

  // 扁平格式：消息本身就是子任务
  if (hasAnyKey(record, ["node_id", "nodeId", "node_name", "nodeName"]) && hasAnyKey(record, ["state", "status"])) {
    return [record];
  }

  return [];
};

/** 收集子任务的原始输出数据（outputs/output/detail/variables 等常用 key） */
const collectOutputs = (record: Record<string, unknown>): Record<string, unknown> => {
  const outputs: Record<string, unknown> = {};
  for (const key of ["outputs", "output", "detail", "variables", "action_data", "actionData", "result"]) {
    if (record[key] !== undefined) {
      outputs[key] = record[key];
    }
  }
  return outputs;
};

// ====================== 状态映射 ======================

const mapTaskflowExecutionStatus = (
  taskState: string | undefined,
  cancelState: string | undefined,
  stopState: string | undefined,
): ExecutionStatus | null => {
  if (normalizeState(stopState) === "stop_unconfirmed") {
    return "stop_unconfirmed";
  }
  const normalizedCancelState = normalizeState(cancelState);
  if (normalizedCancelState === "stop_unconfirmed") {
    return "stop_unconfirmed";
  }
  if (["canceled", "cancelled"].includes(normalizedCancelState ?? "")) {
    // executor 取消完成可能仍沿用 ERROR task_state；客户端以取消语义为准落成 stopped。
    return "stopped";
  }
  return mapExecutionStatus(taskState);
};

/**
 * 将原始执行状态字符串映射为标准 ExecutionStatus。
 *
 * 支持同义词映射：
 * - running / run / started / processing → "running"
 * - succeed / success / succeeded / completed / complete / done / over → "completed"
 * - failed / fail / error → "failed"
 * - timeout → "timeout"
 * - stopped / stop / cancelled / canceled → "stopped"
 * - stop_unconfirmed / STOP_UNCONFIRMED → "stop_unconfirmed"
 */
const mapExecutionStatus = (state: string | undefined): ExecutionStatus | null => {
  const normalized = normalizeState(state);
  if (!normalized) {
    return null;
  }
  if (["running", "run", "started", "processing"].includes(normalized)) {
    return "running";
  }
  if (["succeed", "success", "succeeded", "over", "completed", "complete", "done"].includes(normalized)) {
    return "completed";
  }
  if (["failed", "fail", "error"].includes(normalized)) {
    return "failed";
  }
  if (normalized === "timeout") {
    return "timeout";
  }
  if (normalized === "stop_unconfirmed") {
    return "stop_unconfirmed";
  }
  if (["stopped", "stop", "cancelled", "canceled"].includes(normalized)) {
    return "stopped";
  }
  return null;
};

/**
 * 将原始节点状态字符串映射为标准 ExecutionNodeStatus。
 *
 * 执行状态（execution）和节点状态（node）是不同的粒度：
 * - execution 状态是全局的（running/completed/failed/...）
 * - node 状态是单个任务节点的（pending/queued/running/success/failed/...）
 */
const mapNodeStatus = (state: string | undefined): ExecutionNodeStatus | null => {
  const normalized = normalizeState(state);
  if (!normalized) {
    return null;
  }
  if (normalized === "pending") {
    return "pending";
  }
  if (normalized === "queued") {
    return "queued";
  }
  if (["running", "run", "started", "processing"].includes(normalized)) {
    return "running";
  }
  if (["succeed", "success", "succeeded", "over", "completed", "complete", "done"].includes(normalized)) {
    return "success";
  }
  if (["failed", "fail", "error"].includes(normalized)) {
    return "failed";
  }
  if (normalized === "timeout") {
    return "timeout";
  }
  if (["canceled", "cancelled", "stop_unconfirmed"].includes(normalized)) {
    // 节点结果表当前用 skipped 表达“未按成功路径完成但也不是失败”的停止态；
    // 原始 CANCELED/STOP_UNCONFIRMED 会保留在 raw_sub_task 里用于诊断和恢复门提示。
    return "skipped";
  }
  if (["skipped", "skip"].includes(normalized)) {
    return "skipped";
  }
  return null;
};

/**
 * 根据节点状态映射进度事件类型。
 *
 * 映射规则：
 * - running  → node_start（节点开始执行）
 * - success / skipped → node_end（节点正常结束）
 * - failed / timeout  → node_error（节点异常结束）
 * - 其他     → log（日志消息）
 */
const mapProgressType = (
  status: ExecutionNodeStatus | null,
): Extract<ProgressEventType, "node_start" | "node_end" | "node_error" | "log"> => {
  if (status === "running") {
    return "node_start";
  }
  if (status === "success" || status === "skipped") {
    return "node_end";
  }
  if (status === "failed" || status === "timeout") {
    return "node_error";
  }
  return "log";
};

// ====================== 工具函数 ======================

/** 归一化状态字符串：trim + 小写 */
const normalizeState = (state: string | undefined): string | null =>
  state ? state.trim().toLowerCase() : null;

const readBoolean = (record: Record<string, unknown>, keys: string[]): boolean | undefined => {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "boolean") {
      return value;
    }
  }
  return undefined;
};

/** 安全解析 JSON——失败时返回原始字符串 */
const parsePayload = (payload: string): unknown => {
  try {
    return JSON.parse(payload) as unknown;
  } catch {
    return payload;
  }
};

/** 安全类型守卫：值是否为非 null 的纯对象 */
const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

/** 将任意值规范化为对象数组 */
const normalizeRecordArray = (value: unknown): Record<string, unknown>[] => {
  if (Array.isArray(value)) {
    return value.map(asRecord).filter((item): item is Record<string, unknown> => Boolean(item));
  }
  const record = asRecord(value);
  return record ? [record] : [];
};

/**
 * 从对象中按优先级读取字符串值。
 * 按 keys 数组顺序查找第一个非空字符串，支持 number 类型自动转为字符串。
 */
const readString = (record: Record<string, unknown>, keys: string[]): string | undefined => {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
    if (typeof value === "number" && Number.isFinite(value)) {
      return String(value);
    }
  }
  return undefined;
};

/**
 * 从对象中按优先级读取数值。
 * 按 keys 数组顺序查找第一个有效数值，支持字符串类型自动 parse。
 */
const readNumber = (record: Record<string, unknown>, keys: string[]): number | undefined => {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === "string") {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }
  return undefined;
};

/** 判断对象是否包含 keys 中的任意一个 key */
const hasAnyKey = (record: Record<string, unknown>, keys: string[]): boolean =>
  keys.some((key) => record[key] !== undefined);

/** 毫秒时间戳 → ISO 8601 字符串 */
const toIsoTime = (timestampMs: number | undefined): string | null =>
  timestampMs === undefined ? null : new Date(timestampMs).toISOString();

/**
 * 从 MQTT topic 中提取 aid。
 *
 * 格式约定：`taskflow/{aid}/status`
 */
const extractAidFromStatusTopic = (topic: string): string | undefined => {
  const match = /^taskflow\/([^/]+)\/status$/.exec(topic);
  return match?.[1];
};
