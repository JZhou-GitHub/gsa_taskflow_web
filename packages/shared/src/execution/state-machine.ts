/**
 * 执行状态机——任务流与节点执行状态转换的合法性验证。
 */

import type {
  ExecutionNodeStatus,
  ExecutionStatus,
} from "./types.js";

/**
 * 执行终态集合——到达这些状态后不再接受更新。
 */
export const terminalExecutionStatuses = new Set<ExecutionStatus>([
  "completed",
  "partial",
  "failed",
  "stopped",
  "stop_unconfirmed",
  "timeout",
]);

/**
 * 节点终态集合——到达这些状态后不再接受更新。
 */
export const terminalNodeStatuses = new Set<ExecutionNodeStatus>([
  "success",
  "failed",
  "skipped",
  "timeout",
]);

/**
 * 执行状态转换表——定义每种状态允许转换到的目标状态集合。
 *
 * 转换规则：
 * - pending   → 可转为 pending（重复通知）、running、直接失败/停止/超时
 * - running   → 可转为 running（重复通知）、completed、partial、failed、stopped、stop_unconfirmed、timeout
 * - completed → 终态，只能保持自身
 * - partial   → 终态，只能保持自身
 * - failed    → 终态，只能保持自身
 * - stopped   → 终态，只能保持自身
 * - stop_unconfirmed → 终态，只能保持自身；机器人停止需另行确认
 * - timeout   → 终态，只能保持自身
 */
const executionTransitions: Record<ExecutionStatus, ExecutionStatus[]> = {
  pending: ["pending", "running", "failed", "stopped", "stop_unconfirmed", "timeout"],
  running: [
    "running",
    "completed",
    "partial",
    "failed",
    "stopped",
    "stop_unconfirmed",
    "timeout",
  ],
  completed: ["completed"],
  partial: ["partial"],
  failed: ["failed"],
  stopped: ["stopped"],
  stop_unconfirmed: ["stop_unconfirmed"],
  timeout: ["timeout"],
};

/**
 * 节点状态转换表——定义每种状态允许转换到的目标状态集合。
 *
 * 转换规则：
 * - pending → 可转为 pending、queued、running、skipped、failed、timeout
 * - queued  → 可转为 queued、running、skipped、failed、timeout
 * - running → 可转为 running、success、failed、skipped、timeout
 * - success → 终态
 * - failed  → 终态
 * - skipped → 终态
 * - timeout → 终态
 */
const nodeTransitions: Record<ExecutionNodeStatus, ExecutionNodeStatus[]> = {
  pending: ["pending", "queued", "running", "skipped", "failed", "timeout"],
  queued: ["queued", "running", "skipped", "failed", "timeout"],
  running: ["running", "success", "failed", "skipped", "timeout"],
  success: ["success"],
  failed: ["failed"],
  skipped: ["skipped"],
  timeout: ["timeout"],
};

/** 判断执行状态是否为终态 */
export const isTerminalExecutionStatus = (status: ExecutionStatus): boolean =>
  terminalExecutionStatuses.has(status);

/** 判断节点状态是否为终态 */
export const isTerminalNodeStatus = (status: ExecutionNodeStatus): boolean =>
  terminalNodeStatuses.has(status);

/**
 * 校验执行状态转换是否合法。
 *
 * @param from - 当前状态
 * @param to   - 目标状态
 * @returns 转换是否合法（允许自身到自身的转换，用于处理重复通知）
 */
export const canTransitionExecutionStatus = (
  from: ExecutionStatus,
  to: ExecutionStatus,
): boolean => executionTransitions[from].includes(to);

/**
 * 校验节点状态转换是否合法。
 *
 * @param from - 当前状态
 * @param to   - 目标状态
 * @returns 转换是否合法
 */
export const canTransitionNodeStatus = (
  from: ExecutionNodeStatus,
  to: ExecutionNodeStatus,
): boolean => nodeTransitions[from].includes(to);
