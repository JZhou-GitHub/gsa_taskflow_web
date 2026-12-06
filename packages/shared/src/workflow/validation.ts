/**
 * DAG 校验——工作流结构与参数合法性检查。
 *
 * ## 校验阶段
 *
 * 校验按顺序执行以下检查，发现问题即记录到 issues 数组，后续 YAML 生成
 * 也会在生成前调用此函数作为最后一道防线：
 *
 * 1. **节点基础校验**  — 空 ID、重复 ID、空名称、名称含 "."、重复名称
 * 2. **节点参数校验**  — 必填字段、数值范围、枚举合法性
 * 3. **特殊节点校验**  — start/end 节点数量、入/出度约束
 * 4. **拓扑结构校验**  — 自环、重复边、孤立节点、可达性、环路
 * 5. **代码节点校验**  — script_id 白名单、输入映射类型匹配、输出变量合法性
 * 6. **计时器节点校验** — 时间参数非负
 * 7. **力控节点校验** — 机械臂、移动方向、移动方式和安全参数合法性
 *
 * ## 设计原则
 *
 * - **纯函数**：不依赖数据库或外部状态，方便前端即时预览、保存前拦截和单元测试
 * - **容错继续**：发现问题后不立即中断，继续检查其他节点，一次性暴露所有问题
 * - **分层返回**：除 valid 和 issues 外，同时返回拓扑排序结果，供 YAML 生成复用
 */

import type {
  DagValidationIssue,
  DagValidationOptions,
  DagValidationResult,
  WorkflowDag,
  WorkflowDagDebugSummary,
  WorkflowEdge,
  WorkflowNode,
  WorkflowNodeDefinition,
} from "./types.js";
import {
  buildAvailableWorkflowVariables,
  isBlankCodeInputMapping,
  isBlankCodeOutputVariable,
  normalizeWorkflowDataType,
} from "./variables.js";
import {
  getTaskflowNodeCapability,
  isTaskflowNodeTypeAllowedInLoop,
} from "./capabilities.js";

/**
 * 判断一个配置值是否为空。
 * undefined、null、空字符串（trim 后）均视为空。
 */
const isEmptyConfigValue = (value: unknown): boolean =>
  value === undefined || value === null || (typeof value === "string" && value.trim() === "");

/**
 * 校验 DAG 的结构合法性和节点参数完整性。
 *
 * 这个函数刻意保持纯函数形态，方便前端即时预览、保存前拦截和后续单元测试共用。
 *
 * @param dag     - 待校验的工作流 DAG
 * @param options - 可选配置，包含节点定义列表等
 * @returns 校验结果，包括是否通过、问题列表、拓扑排序节点序列和分层结构
 *
 * @example
 * // 基本用法
 * const result = validateWorkflowDag(dag);
 * if (!result.valid) {
 *   console.error(result.issues.filter(i => i.severity === 'error'));
 * }
 *
 * @example
 * // 带节点定义的完整校验
 * const result = validateWorkflowDag(dag, { nodeDefinitions: definitions });
 */
export const validateWorkflowDag = (
  dag: WorkflowDag,
  options: DagValidationOptions = {},
): DagValidationResult => {
  const issues: DagValidationIssue[] = [];

  // 节点查找索引
  const nodesById = new Map<string, WorkflowNode>();
  // 保持节点输入顺序，用于拓扑排序
  const nodeOrder: string[] = [];
  // displayName → nodeId[] 映射，用于检测重名
  const displayNameToIds = new Map<string, string[]>();
  // type → definition 映射，用于参数校验
  const nodeDefinitionByType = new Map(
    (options.nodeDefinitions ?? []).map((definition) => [definition.type, definition]),
  );
  // 传入节点定义时才提示未知类型，便于早期空库或迁移阶段仍能打开旧 DAG。
  const shouldValidateNodeDefinitions = options.nodeDefinitions !== undefined;

  // ======================== 第 1 阶段：节点基础校验 ========================
  for (const node of dag.nodes) {
    const nodeId = node.id.trim();
    const displayName = node.displayName.trim();

    // 1.1 空 ID 检查
    if (!nodeId) {
      issues.push({
        severity: "error",
        code: "EMPTY_NODE_ID",
        message: "存在空节点 ID",
      });
      continue;
    }

    // 1.2 重复 ID 检查
    if (nodesById.has(nodeId)) {
      issues.push({
        severity: "error",
        code: "DUPLICATE_NODE_ID",
        message: `节点 ID 重复: ${nodeId}`,
        nodeId,
      });
      continue;
    }

    nodesById.set(nodeId, node);
    nodeOrder.push(nodeId);

    // 1.3 空名称检查
    if (!displayName) {
      issues.push({
        severity: "error",
        code: "EMPTY_DISPLAY_NAME",
        message: `节点 ${nodeId} 的名称不能为空`,
        nodeId,
      });
    } else if (displayName.includes(".")) {
      // 1.4 名称含 "." 检查——"." 会破坏变量引用路径 `$.variables.{name}.detail.outputs.{key}` 的解析
      issues.push({
        severity: "error",
        code: "INVALID_DISPLAY_NAME",
        message: `节点名称不能包含 ".": ${displayName}`,
        nodeId,
      });
    } else {
      displayNameToIds.set(displayName, [...(displayNameToIds.get(displayName) ?? []), nodeId]);
    }

    // ======================== 第 2 阶段：节点参数校验 ========================
    const definition = nodeDefinitionByType.get(node.type);
    const capability = getTaskflowNodeCapability(node.type);
    if (!capability) {
      issues.push({
        severity: "error",
        code: "TASKFLOW_NODE_CAPABILITY_UNKNOWN",
        message: `节点 ${displayName || nodeId} 类型未纳入当前 Taskflow 能力清单: ${node.type}`,
        nodeId,
      });
    } else if (!capability.taskflowPublishable) {
      issues.push({
        severity: "error",
        code: "TASKFLOW_NODE_NOT_PUBLISHABLE",
        message: `节点 ${displayName || nodeId} 当前不可下发: ${capability.reason ?? node.type}`,
        nodeId,
      });
    }

    if (!definition) {
      if (shouldValidateNodeDefinitions) {
        issues.push({
          severity: "warning",
          code: "UNKNOWN_NODE_TYPE",
          message: `节点 ${displayName || nodeId} 暂无节点定义，将按通用节点保存`,
          nodeId,
        });
      }
    } else {
      // 节点定义里的 configFields 是表单与保存校验的共同来源，避免前后端各写一套规则。
      for (const field of definition.configFields) {
        const value = node.params[field.key];

        // 必填字段检查
        if (field.required && isEmptyConfigValue(value)) {
          issues.push({
            severity: "error",
            code: "MISSING_REQUIRED_PARAM",
            message: `节点 ${displayName || nodeId} 缺少必填参数: ${field.label}`,
            nodeId,
          });
          continue;
        }

        // 数值类型检查 + 范围校验
        if (field.type === "number" && !isEmptyConfigValue(value)) {
          if (typeof value !== "number" || !Number.isFinite(value)) {
            issues.push({
              severity: "error",
              code: "INVALID_NUMBER_PARAM",
              message: `节点 ${displayName || nodeId} 的 ${field.label} 必须是数字`,
              nodeId,
            });
            continue;
          }

          if (field.min !== undefined && value < field.min) {
            issues.push({
              severity: "error",
              code: "NUMBER_PARAM_TOO_SMALL",
              message: `节点 ${displayName || nodeId} 的 ${field.label} 不能小于 ${field.min}`,
              nodeId,
            });
          }

          if (field.max !== undefined && value > field.max) {
            issues.push({
              severity: "error",
              code: "NUMBER_PARAM_TOO_LARGE",
              message: `节点 ${displayName || nodeId} 的 ${field.label} 不能大于 ${field.max}`,
              nodeId,
            });
          }
        }

        // 下拉选项合法性检查
        if (field.type === "select" && !isEmptyConfigValue(value)) {
          const validValues = new Set((field.options ?? []).map((option) => option.value));
          if (!validValues.has(value as string | number | boolean)) {
            issues.push({
              severity: "error",
              code: "INVALID_SELECT_PARAM",
              message: `节点 ${displayName || nodeId} 的 ${field.label} 选项无效`,
              nodeId,
            });
          }
        }
      }
    }

    // ======================== 第 5 阶段：代码节点专项校验 ========================
    if (node.type === "action.script_skill") {
      validateCodeNodeParams({
        dag,
        node,
        displayName: displayName || nodeId,
        nodeDefinitions: nodeDefinitionByType,
        issues,
      });
    }

    // ======================== 第 6 阶段：循环 / 定时器节点协议校验 ========================
    if (node.type === "logic.timer") {
      validateTimerNodeParams(node, displayName || nodeId, issues);
    }

    if (node.type === "logic.loop") {
      validateLoopNodeParams(node, displayName || nodeId, issues);
    }

    if (node.type === "action.force_control_skill") {
      validateForceControlNodeParams(node, displayName || nodeId, issues);
    }

    if (node.type === "action.motion_plan_skill") {
      validateMotionPlanNodeParams(node, displayName || node.id, issues);
      validateMotionQrPoseBindings({
        dag,
        node,
        displayName: displayName || nodeId,
        issues,
      });
    }
  }

  // 1.5 重复名称检查（所有节点遍历完毕后才能判定）
  for (const [displayName, nodeIds] of displayNameToIds.entries()) {
    if (nodeIds.length > 1) {
      issues.push({
        severity: "error",
        code: "DUPLICATE_DISPLAY_NAME",
        message: `节点名称重复: ${displayName}`,
        nodeId: nodeIds[0],
      });
    }
  }

  // ======================== 第 3 阶段：特殊节点校验 ========================
  const startNodes = [...nodesById.values()].filter((node) => node.type === "special.start");
  const endNodes = [...nodesById.values()].filter((node) => node.type === "special.end");

  // 3.1 有且仅有一个开始节点
  if (startNodes.length !== 1) {
    issues.push({
      severity: "error",
      code: "INVALID_START_COUNT",
      message: startNodes.length === 0 ? "工作流必须包含一个开始节点" : "工作流只能包含一个开始节点",
    });
  }

  // 3.2 有且仅有一个结束节点
  if (endNodes.length !== 1) {
    issues.push({
      severity: "error",
      code: "INVALID_END_COUNT",
      message: endNodes.length === 0 ? "工作流必须包含一个结束节点" : "工作流只能包含一个结束节点",
    });
  }

  // ======================== 第 4 阶段：分层拓扑结构校验 ========================
  const childNodeIdsByLoopId = new Map<string, string[]>();
  for (const nodeId of nodeOrder) {
    const node = nodesById.get(nodeId);
    if (!node) {
      continue;
    }

    validateNodeParent(node, nodesById, issues);
    const parentNodeId = node.ui.parentNode;
    if (parentNodeId && nodesById.get(parentNodeId)?.type === "logic.loop") {
      childNodeIdsByLoopId.set(parentNodeId, [
        ...(childNodeIdsByLoopId.get(parentNodeId) ?? []),
        nodeId,
      ]);
    }
  }

  const topLevelNodeIds = nodeOrder.filter((nodeId) => !nodesById.get(nodeId)?.ui.parentNode);
  const topLevelEdges: WorkflowEdge[] = [];
  const internalEdgesByLoopId = new Map<string, WorkflowEdge[]>();
  const edgeIds = new Set<string>();
  const edgeEndpoints = new Set<string>();

  for (const edge of dag.edges) {
    // 4.1 重复边 ID 检查
    if (edgeIds.has(edge.id)) {
      issues.push({
        severity: "error",
        code: "DUPLICATE_EDGE_ID",
        message: `连线 ID 重复: ${edge.id}`,
        edgeId: edge.id,
      });
      continue;
    }
    edgeIds.add(edge.id);

    // 4.2 引用不存在节点检查
    const sourceExists = nodesById.has(edge.source);
    const targetExists = nodesById.has(edge.target);

    if (!sourceExists || !targetExists) {
      issues.push({
        severity: "error",
        code: "INVALID_EDGE_REF",
        message: `连线 ${edge.id} 引用了不存在的节点`,
        edgeId: edge.id,
      });
      continue;
    }

    // 4.3 自环检查
    if (edge.source === edge.target) {
      issues.push({
        severity: "error",
        code: "SELF_LOOP_EDGE",
        message: `节点 ${edge.source} 不能连接自身`,
        nodeId: edge.source,
        edgeId: edge.id,
      });
      continue;
    }

    // 4.4 重复端点检查（同一对 source/target 只允许一条连线）
    const endpointKey = `${edge.source}->${edge.target}`;
    if (edgeEndpoints.has(endpointKey)) {
      const sourceName = nodesById.get(edge.source)?.displayName || edge.source;
      const targetName = nodesById.get(edge.target)?.displayName || edge.target;
      issues.push({
        severity: "error",
        code: "DUPLICATE_EDGE_ENDPOINTS",
        message: `节点 ${sourceName} 到 ${targetName} 已存在连线`,
        nodeId: edge.source,
        edgeId: edge.id,
      });
      continue;
    }
    edgeEndpoints.add(endpointKey);

    const sourceParentId = nodesById.get(edge.source)?.ui.parentNode;
    const targetParentId = nodesById.get(edge.target)?.ui.parentNode;
    if (sourceParentId !== targetParentId) {
      issues.push({
        severity: "error",
        code: "CROSS_CONTAINER_BOUNDARY",
        message: "容器内部节点只能连接同一个容器内部节点，容器外部只能连接容器节点本身",
        edgeId: edge.id,
      });
      continue;
    }

    const parentNode = sourceParentId ? nodesById.get(sourceParentId) : undefined;
    if (
      parentNode?.type === "logic.parallel" &&
      nodesById.get(edge.source)?.ui.parentBranch !== nodesById.get(edge.target)?.ui.parentBranch
    ) {
      issues.push({
        severity: "error",
        code: "CROSS_PARALLEL_BRANCH_EDGE",
        message: "并行分支之间不能直接连线",
        edgeId: edge.id,
      });
      continue;
    }

    if (sourceParentId && nodesById.get(sourceParentId)?.type === "logic.loop") {
      internalEdgesByLoopId.set(sourceParentId, [
        ...(internalEdgesByLoopId.get(sourceParentId) ?? []),
        edge,
      ]);
    } else {
      topLevelEdges.push(edge);
    }
  }

  const topLevelGraph = buildScopedGraph(topLevelNodeIds, topLevelEdges);

  // 3.3 start 节点不能有输入连线
  // 3.4 end 节点不能有输出连线
  // 4.5 顶层业务节点不能孤立（循环内部节点由循环体单独校验）
  for (const nodeId of topLevelNodeIds) {
    const node = nodesById.get(nodeId);
    if (!node) {
      continue;
    }
    const incoming = topLevelGraph.incomingCount.get(node.id) ?? 0;
    const outgoing = topLevelGraph.outgoingCount.get(node.id) ?? 0;

    if (node.type === "special.start" && incoming > 0) {
      issues.push({
        severity: "error",
        code: "START_HAS_INCOMING",
        message: "开始节点不能有输入连线",
        nodeId: node.id,
      });
    }

    if (node.type === "special.end" && outgoing > 0) {
      issues.push({
        severity: "error",
        code: "END_HAS_OUTGOING",
        message: "结束节点不能有输出连线",
        nodeId: node.id,
      });
    }

    if (outgoing > 1 && !canNodeEmitMultipleOutgoing(node)) {
      issues.push({
        severity: "error",
        code: "NODE_MULTIPLE_OUTGOING_UNSUPPORTED",
        message: `节点 ${node.displayName || node.id} 当前只能有一条输出连线`,
        nodeId: node.id,
      });
    }

    if (node.category !== "special" && incoming + outgoing === 0) {
      issues.push({
        severity: "error",
        code: "ISOLATED_BUSINESS_NODE",
        message: `业务节点 ${node.displayName || node.id} 未连接到工作流`,
        nodeId: node.id,
      });
    }
  }

  const topologicalResult = topologicallySortScopedGraph(topLevelNodeIds, topLevelGraph);
  const topoNodeIds = topologicalResult.topoNodeIds;
  const levels = topologicalResult.levels;
  validateParallelMotionForceArmConflicts(levels, nodesById, issues);

  // 环路检测：如果还有节点没被消费，说明有环
  if (topoNodeIds.length !== topLevelNodeIds.length) {
    issues.push({
      severity: "error",
      code: "CYCLE_DETECTED",
      message: "顶层工作流中存在环路",
    });
  }

  // ======================== 4.7 可达性检查 ========================
  const startNode = startNodes[0];
  if (startNode) {
    // 从起始节点正向 BFS：任何不在可达集合中的节点都无法被执行到
    const reachable = traverseNodeIds(startNode.id, topLevelGraph.adjacency);
    for (const nodeId of topLevelNodeIds) {
      if (nodeId !== startNode.id && !reachable.has(nodeId)) {
        const node = nodesById.get(nodeId);
        issues.push({
          severity: "error",
          code: "UNREACHABLE_FROM_START",
          message: `节点 ${node?.displayName || nodeId} 未连接到开始节点`,
          nodeId,
        });
      }
    }
  }

  if (endNodes.length === 1) {
    // 从唯一结束节点反向遍历，用来发现"能启动但无法收敛到结束"的流程。
    const canReachEnd = new Set<string>();
    for (const nodeId of traverseNodeIds(endNodes[0].id, topLevelGraph.reverseAdjacency)) {
      canReachEnd.add(nodeId);
    }

    for (const nodeId of topLevelNodeIds) {
      if (!canReachEnd.has(nodeId)) {
        const node = nodesById.get(nodeId);
        issues.push({
          severity: "error",
          code: "CANNOT_REACH_END",
          message: `节点 ${node?.displayName || nodeId} 未连接到结束节点`,
          nodeId,
        });
      }
    }
  }

  for (const loopNode of [...nodesById.values()].filter((node) => node.type === "logic.loop")) {
    validateLoopBody({
      loopNode,
      childNodeIds: childNodeIdsByLoopId.get(loopNode.id) ?? [],
      internalEdges: internalEdgesByLoopId.get(loopNode.id) ?? [],
      nodesById,
      issues,
    });
  }

  return {
    // 只要存在任何 error 级别的问题，整个 DAG 即视为校验不通过
    valid: !issues.some((issue) => issue.severity === "error"),
    issues,
    topoNodeIds,
    levels,
  };
};

/**
 * 生成 DAG 的调试摘要——快速查看节点/边统计、校验结果和拓扑顺序。
 *
 * @param dag        - 工作流 DAG
 * @param validation - 可选的预校验结果，不传则自动调用 validateWorkflowDag()
 */
export const summarizeWorkflowDag = (
  dag: WorkflowDag,
  validation: DagValidationResult = validateWorkflowDag(dag),
): WorkflowDagDebugSummary => ({
  nodeCount: dag.nodes.length,
  edgeCount: dag.edges.length,
  startNodeIds: dag.nodes.filter((node) => node.type === "special.start").map((node) => node.id),
  endNodeIds: dag.nodes.filter((node) => node.type === "special.end").map((node) => node.id),
  actionNodeCount: dag.nodes.filter((node) => node.category === "action").length,
  validationErrorCount: validation.issues.filter((issue) => issue.severity === "error").length,
  validationWarningCount: validation.issues.filter((issue) => issue.severity === "warning").length,
  topoNodeIds: validation.topoNodeIds,
});

// ====================== 内部工具函数 ======================

/**
 * 从起始节点沿邻接表 DFS 遍历，返回所有可达节点的集合。
 * 用于正向可达性（从 start 出发）和反向可达性（从 end 回溯）。
 */
const traverseNodeIds = (startNodeId: string, adjacency: Map<string, string[]>): Set<string> => {
  const visited = new Set<string>();
  const stack = [startNodeId];

  while (stack.length > 0) {
    const nodeId = stack.pop();
    if (!nodeId || visited.has(nodeId)) {
      continue;
    }

    visited.add(nodeId);
    for (const nextNodeId of adjacency.get(nodeId) ?? []) {
      stack.push(nextNodeId);
    }
  }

  return visited;
};

type ScopedGraph = {
  incomingCount: Map<string, number>;
  outgoingCount: Map<string, number>;
  adjacency: Map<string, string[]>;
  reverseAdjacency: Map<string, string[]>;
  indegree: Map<string, number>;
};

const canNodeEmitMultipleOutgoing = (node: WorkflowNode): boolean => {
  // 条件判断的多个出口由 sourceHandle 绑定到具体分支；执行语义未接入前仅作为客户端编排结构保存。
  return node.type === "logic.condition";
};

const validateNodeParent = (
  node: WorkflowNode,
  nodesById: Map<string, WorkflowNode>,
  issues: DagValidationIssue[],
): void => {
  const parentNodeId = node.ui.parentNode;
  if (!parentNodeId) {
    return;
  }

  const parentNode = nodesById.get(parentNodeId);
  if (!parentNode || !["logic.loop", "logic.parallel"].includes(parentNode.type)) {
    issues.push({
      severity: "error",
      code: "INVALID_PARENT_NODE",
      message: `节点 ${node.displayName || node.id} 的父节点必须是循环或并行节点`,
      nodeId: node.id,
    });
    return;
  }

  if (parentNode.type === "logic.parallel") {
    if (parentNode.ui.parentNode || node.category === "special" || node.type === "logic.parallel") {
      issues.push({
        severity: "error",
        code: "INVALID_PARALLEL_CHILD_NODE",
        message: "并行画布暂不支持开始、结束或嵌套并行节点",
        nodeId: node.id,
      });
    }
    return;
  }

  if (parentNode.ui.parentNode || node.type === "logic.loop") {
    issues.push({
      severity: "error",
      code: "NESTED_LOOP_NOT_SUPPORTED",
      message: "v1 暂不支持嵌套循环",
      nodeId: node.id,
    });
  }

  if (node.category === "special" || !isTaskflowNodeTypeAllowedInLoop(node.type)) {
    issues.push({
      severity: "error",
      code: "INVALID_LOOP_CHILD_NODE",
      message: "循环内部暂只支持运动、末端、代码、定时器节点",
      nodeId: node.id,
    });
  }
};

const validateTimerNodeParams = (
  node: WorkflowNode,
  displayName: string,
  issues: DagValidationIssue[],
): void => {
  if (readString(node.params.timer_mode) !== "rel") {
    issues.push({
      severity: "error",
      code: "INVALID_TIMER_MODE",
      message: `定时器节点 ${displayName} 目前只支持等待时长模式`,
      nodeId: node.id,
    });
  }

  const duration = node.params.duration;
  if (typeof duration !== "number" || !Number.isFinite(duration) || duration < 0) {
    issues.push({
      severity: "error",
      code: "INVALID_TIMER_DURATION",
      message: `定时器节点 ${displayName} 的等待时长必须大于等于 0`,
      nodeId: node.id,
    });
  }
};

const validateLoopNodeParams = (
  node: WorkflowNode,
  displayName: string,
  issues: DagValidationIssue[],
): void => {
  if (readString(node.params.loop_mode) !== "count") {
    issues.push({
      severity: "error",
      code: "INVALID_LOOP_MODE",
      message: `循环节点 ${displayName} 目前只支持固定次数循环`,
      nodeId: node.id,
    });
  }

  const iterationMax = node.params.iteration_max;
  if (
    typeof iterationMax !== "number" ||
    !Number.isFinite(iterationMax) ||
    !Number.isInteger(iterationMax) ||
    iterationMax < 1 ||
    iterationMax > 100
  ) {
    issues.push({
      severity: "error",
      code: "INVALID_LOOP_ITERATION_MAX",
      message: `循环节点 ${displayName} 的循环次数必须是 1-100 的整数`,
      nodeId: node.id,
    });
  }
};

const forceControlArms = new Set(["left_arm", "right_arm"]);
const forceControlMethods = new Set(["smooth_move", "move_until_force"]);

const validateForceControlNodeParams = (
  node: WorkflowNode,
  displayName: string,
  issues: DagValidationIssue[],
): void => {
  const arm = readString(node.params.arm);
  if (!forceControlArms.has(arm)) {
    issues.push({
      severity: "error",
      code: "INVALID_FORCE_CONTROL_ARM",
      message: `力控节点 ${displayName} 只支持左臂或右臂`,
      nodeId: node.id,
    });
  }

  const method = readString(node.params.method);
  if (!forceControlMethods.has(method)) {
    issues.push({
      severity: "error",
      code: "INVALID_FORCE_CONTROL_METHOD",
      message: `力控节点 ${displayName} 只支持平滑移动或移动直到受力`,
      nodeId: node.id,
    });
  }

  const deltaXyz = readFiniteNumberArray(node.params.delta_xyz);
  if (deltaXyz.length !== 3) {
    issues.push({
      severity: "error",
      code: "INVALID_FORCE_CONTROL_DELTA_XYZ",
      message: `力控节点 ${displayName} 的末端相对移动方向必须是 3 个数字`,
      nodeId: node.id,
    });
  } else if (deltaXyz.every((value) => Math.abs(value) < 1e-12)) {
    issues.push({
      severity: "error",
      code: "ZERO_FORCE_CONTROL_DELTA_XYZ",
      message: `力控节点 ${displayName} 的末端相对移动方向不能全为 0`,
      nodeId: node.id,
    });
  }

  const forceThreshold = node.params.force_threshold;
  if (
    method === "move_until_force" &&
    (typeof forceThreshold !== "number" || !Number.isFinite(forceThreshold) || forceThreshold <= 0)
  ) {
    issues.push({
      severity: "error",
      code: "INVALID_FORCE_CONTROL_THRESHOLD",
      message: `力控节点 ${displayName} 的外力阈值必须大于 0`,
      nodeId: node.id,
    });
  }

  const timeoutS = node.params.timeout_s;
  if (typeof timeoutS !== "number" || !Number.isFinite(timeoutS) || timeoutS <= 0) {
    issues.push({
      severity: "error",
      code: "INVALID_FORCE_CONTROL_TIMEOUT",
      message: `力控节点 ${displayName} 的超时时长必须大于 0`,
      nodeId: node.id,
    });
  }

  const controlHz = node.params.control_hz;
  if (
    typeof controlHz !== "number" ||
    !Number.isFinite(controlHz) ||
    !Number.isInteger(controlHz) ||
    controlHz < 1 ||
    controlHz > 100
  ) {
    issues.push({
      severity: "error",
      code: "INVALID_FORCE_CONTROL_HZ",
      message: `力控节点 ${displayName} 的控制频率必须是 1-100 的整数`,
      nodeId: node.id,
    });
  }

  const step = node.params.step;
  if (typeof step !== "number" || !Number.isFinite(step) || step < 0.001 || step > 0.05) {
    issues.push({
      severity: "error",
      code: "INVALID_FORCE_CONTROL_STEP",
      message: `力控节点 ${displayName} 的步长必须在 0.001-0.05m 之间`,
      nodeId: node.id,
    });
  }
};

type ValidateMotionQrPoseBindingsArgs = {
  dag: WorkflowDag;
  node: WorkflowNode;
  displayName: string;
  issues: DagValidationIssue[];
};

type MotionBodyPartKey = "left_arm" | "right_arm" | "waist";
type MotionControlType = "ABS_JOINT" | "ABS_POSE" | "DELTA_POSE";

const motionBodyPartKeys: MotionBodyPartKey[] = ["left_arm", "right_arm", "waist"];
const motionBodyPartLabels: Record<MotionBodyPartKey, string> = {
  left_arm: "左臂",
  right_arm: "右臂",
  waist: "腰部",
};
const motionControlTypes = new Set<MotionControlType>(["ABS_JOINT", "ABS_POSE", "DELTA_POSE"]);

const validateMotionPlanNodeParams = (
  node: WorkflowNode,
  displayName: string,
  issues: DagValidationIssue[],
): void => {
  const legacyBodyPart = readString(node.params.bodyPart);
  if (legacyBodyPart) {
    const controlType = readString(node.params.controlMode);
    if (legacyBodyPart === "waist" && controlType && controlType !== "ABS_JOINT") {
      issues.push({
        severity: "error",
        code: "INVALID_MOTION_WAIST_CONTROL_TYPE",
        message: `位控节点 ${displayName} 的腰部只支持绝对关节角`,
        nodeId: node.id,
      });
    }
    return;
  }

  const enabledAbsPoseParts: MotionBodyPartKey[] = [];
  for (const bodyPart of motionBodyPartKeys) {
    const enabled = readBooleanWithFallback(
      node.params[`${bodyPart}_enabled`],
      bodyPart === "left_arm",
    );
    if (!enabled) {
      continue;
    }

    const controlType = readString(node.params[`${bodyPart}_control_type`]) || "ABS_JOINT";
    if (!motionControlTypes.has(controlType as MotionControlType)) {
      issues.push({
        severity: "error",
        code: "INVALID_MOTION_CONTROL_TYPE",
        message: `位控节点 ${displayName} 的${motionBodyPartLabels[bodyPart]}控制类型无效`,
        nodeId: node.id,
      });
      continue;
    }

    if (bodyPart === "waist" && controlType !== "ABS_JOINT") {
      issues.push({
        severity: "error",
        code: "INVALID_MOTION_WAIST_CONTROL_TYPE",
        message: `位控节点 ${displayName} 的腰部只支持绝对关节角`,
        nodeId: node.id,
      });
      continue;
    }

    if (controlType === "ABS_POSE") {
      enabledAbsPoseParts.push(bodyPart);
    }
  }

  if (enabledAbsPoseParts.length > 1) {
    issues.push({
      severity: "error",
      code: "MULTI_ABS_POSE_TARGET_NOT_SUPPORTED",
      message: `位控节点 ${displayName} 当前一次只支持一个手臂绝对位姿目标`,
      nodeId: node.id,
    });
  }
};

const validateMotionQrPoseBindings = ({
  dag,
  node,
  displayName,
  issues,
}: ValidateMotionQrPoseBindingsArgs): void => {
  for (const bodyPart of ["left_arm", "right_arm"] as const) {
    const parsed = parseQrPoseActionDataReference(node.params[`${bodyPart}_action_data`]);
    if (!parsed) {
      continue;
    }

    const qrNode = dag.nodes.find(
      (item) =>
        item.type === "action.qr_pose_skill" &&
        (item.displayName || item.id) === parsed.nodeName,
    );
    if (!qrNode) {
      issues.push({
        severity: "error",
        code: "MOTION_QR_POSE_BINDING_NODE_NOT_FOUND",
        message: `位控节点 ${displayName} 引用的二维码定位节点 ${parsed.nodeName} 不存在`,
        nodeId: node.id,
      });
      continue;
    }

    const targetPointNames = readStringArray(qrNode.params.targetPointNames);
    if (!targetPointNames.includes(parsed.targetPointName)) {
      issues.push({
        severity: "error",
        code: "MOTION_QR_POSE_BINDING_TARGET_NOT_FOUND",
        message: `位控节点 ${displayName} 引用的二维码定位点位 ${parsed.targetPointName} 不属于 ${parsed.nodeName} 当前点位配置，请重新选择`,
        nodeId: node.id,
      });
    }
  }
};

const parseQrPoseActionDataReference = (
  value: unknown,
): { nodeName: string; targetPointName: string } | null => {
  if (typeof value !== "string") {
    return null;
  }
  const reference = value.trim();
  const prefix = "$.variables.";
  const suffix = ".detail.outputs.action_data.";
  if (!reference.startsWith(prefix)) {
    return null;
  }
  const body = reference.slice(prefix.length);
  const suffixIndex = body.indexOf(suffix);
  if (suffixIndex <= 0) {
    return null;
  }
  const nodeName = body.slice(0, suffixIndex);
  const targetPointName = body.slice(suffixIndex + suffix.length);
  return nodeName && targetPointName ? { nodeName, targetPointName } : null;
};

const readStringArray = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
    : [];

const readFiniteNumberArray = (value: unknown): number[] => {
  if (Array.isArray(value)) {
    const numbers = value.map((item) => Number(item));
    return numbers.every(Number.isFinite) ? numbers : [];
  }

  if (typeof value !== "string") {
    return [];
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return [];
  }

  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (Array.isArray(parsed)) {
      const numbers = parsed.map((item) => Number(item));
      return numbers.every(Number.isFinite) ? numbers : [];
    }
  } catch {
    // 允许逗号/空格分隔的轻量输入，解析失败后继续按分隔符处理。
  }

  const numbers = trimmed.split(/[,\s]+/).map((item) => Number(item));
  return numbers.every(Number.isFinite) ? numbers : [];
};

type ArmKey = "left_arm" | "right_arm";

const armLabels: Record<ArmKey, string> = {
  left_arm: "左臂",
  right_arm: "右臂",
};

const validateParallelMotionForceArmConflicts = (
  levels: string[][],
  nodesById: Map<string, WorkflowNode>,
  issues: DagValidationIssue[],
): void => {
  for (const level of levels) {
    const motionNodesByArm = new Map<ArmKey, WorkflowNode>();
    const forceNodesByArm = new Map<ArmKey, WorkflowNode>();

    for (const nodeId of level) {
      const node = nodesById.get(nodeId);
      if (!node) {
        continue;
      }

      if (node.type === "action.motion_plan_skill") {
        for (const arm of getMotionControlledArms(node)) {
          motionNodesByArm.set(arm, node);
        }
      }
      if (node.type === "action.force_control_skill") {
        const arm = getForceControlledArm(node);
        if (arm) {
          forceNodesByArm.set(arm, node);
        }
      }
    }

    for (const arm of Object.keys(armLabels) as ArmKey[]) {
      const motionNode = motionNodesByArm.get(arm);
      const forceNode = forceNodesByArm.get(arm);
      if (!motionNode || !forceNode) {
        continue;
      }
      issues.push({
        severity: "error",
        code: "PARALLEL_MOTION_FORCE_SAME_ARM",
        message: `位控节点 ${motionNode.displayName || motionNode.id} 与力控节点 ${forceNode.displayName || forceNode.id} 不能并行控制同一${armLabels[arm]}`,
        nodeId: forceNode.id,
      });
    }
  }
};

const getMotionControlledArms = (node: WorkflowNode): ArmKey[] => {
  const bodyPart = node.params.bodyPart;
  if (bodyPart === "left_arm" || bodyPart === "right_arm") {
    return [bodyPart];
  }

  const result: ArmKey[] = [];
  if (readBooleanWithFallback(node.params.left_arm_enabled, true)) {
    result.push("left_arm");
  }
  if (readBooleanWithFallback(node.params.right_arm_enabled, false)) {
    result.push("right_arm");
  }
  return result;
};

const getForceControlledArm = (node: WorkflowNode): ArmKey | null => {
  const arm = node.params.arm;
  if (arm === "left_arm" || arm === "right_arm") {
    return arm;
  }
  return null;
};

const readBooleanWithFallback = (value: unknown, fallback: boolean): boolean =>
  typeof value === "boolean" ? value : fallback;

const buildScopedGraph = (nodeIds: string[], edges: WorkflowEdge[]): ScopedGraph => {
  const incomingCount = new Map<string, number>();
  const outgoingCount = new Map<string, number>();
  const adjacency = new Map<string, string[]>();
  const reverseAdjacency = new Map<string, string[]>();
  const indegree = new Map<string, number>();

  for (const nodeId of nodeIds) {
    incomingCount.set(nodeId, 0);
    outgoingCount.set(nodeId, 0);
    adjacency.set(nodeId, []);
    reverseAdjacency.set(nodeId, []);
    indegree.set(nodeId, 0);
  }

  for (const edge of edges) {
    if (!adjacency.has(edge.source) || !adjacency.has(edge.target)) {
      continue;
    }
    outgoingCount.set(edge.source, (outgoingCount.get(edge.source) ?? 0) + 1);
    incomingCount.set(edge.target, (incomingCount.get(edge.target) ?? 0) + 1);
    adjacency.get(edge.source)?.push(edge.target);
    reverseAdjacency.get(edge.target)?.push(edge.source);
    indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1);
  }

  return { incomingCount, outgoingCount, adjacency, reverseAdjacency, indegree };
};

const topologicallySortScopedGraph = (
  nodeIds: string[],
  graph: ScopedGraph,
): { topoNodeIds: string[]; levels: string[][] } => {
  const indegree = new Map(graph.indegree);
  const topoNodeIds: string[] = [];
  const levels: string[][] = [];
  let queue = nodeIds.filter((nodeId) => (indegree.get(nodeId) ?? 0) === 0);

  while (queue.length > 0) {
    const currentLevel = queue;
    const nextQueue: string[] = [];
    levels.push(currentLevel);

    for (const nodeId of currentLevel) {
      topoNodeIds.push(nodeId);
      for (const targetId of graph.adjacency.get(nodeId) ?? []) {
        const nextIndegree = (indegree.get(targetId) ?? 0) - 1;
        indegree.set(targetId, nextIndegree);
        if (nextIndegree === 0) {
          nextQueue.push(targetId);
        }
      }
    }

    queue = nextQueue;
  }

  return { topoNodeIds, levels };
};

const validateLoopBody = ({
  loopNode,
  childNodeIds,
  internalEdges,
  nodesById,
  issues,
}: {
  loopNode: WorkflowNode;
  childNodeIds: string[];
  internalEdges: WorkflowEdge[];
  nodesById: Map<string, WorkflowNode>;
  issues: DagValidationIssue[];
}): void => {
  if (childNodeIds.length === 0) {
    issues.push({
      severity: "error",
      code: "EMPTY_LOOP_BODY",
      message: `循环节点 ${loopNode.displayName || loopNode.id} 内部不能为空`,
      nodeId: loopNode.id,
    });
    return;
  }

  const graph = buildScopedGraph(childNodeIds, internalEdges);
  const topologicalResult = topologicallySortScopedGraph(childNodeIds, graph);
  if (topologicalResult.topoNodeIds.length !== childNodeIds.length) {
    issues.push({
      severity: "error",
      code: "LOOP_BODY_CYCLE_DETECTED",
      message: `循环节点 ${loopNode.displayName || loopNode.id} 内部存在环路`,
      nodeId: loopNode.id,
    });
  }

  const entryNodeIds = childNodeIds.filter((nodeId) => (graph.incomingCount.get(nodeId) ?? 0) === 0);
  const exitNodeIds = childNodeIds.filter((nodeId) => (graph.outgoingCount.get(nodeId) ?? 0) === 0);
  if (entryNodeIds.length !== 1) {
    issues.push({
      severity: "error",
      code: "LOOP_BODY_ENTRY_COUNT_INVALID",
      message: `循环节点 ${loopNode.displayName || loopNode.id} 内部必须有且仅有一个入口节点`,
      nodeId: loopNode.id,
    });
  }
  if (exitNodeIds.length !== 1) {
    issues.push({
      severity: "error",
      code: "LOOP_BODY_EXIT_COUNT_INVALID",
      message: `循环节点 ${loopNode.displayName || loopNode.id} 内部必须有且仅有一个出口节点`,
      nodeId: loopNode.id,
    });
  }

  if (internalEdges.length !== Math.max(0, childNodeIds.length - 1)) {
    issues.push({
      severity: "error",
      code: "LOOP_BODY_NOT_LINEAR",
      message: `循环节点 ${loopNode.displayName || loopNode.id} 内部必须是单入口单出口线性链`,
      nodeId: loopNode.id,
    });
  }

  const entryNodeId = entryNodeIds[0];
  const exitNodeId = exitNodeIds[0];
  for (const childNodeId of childNodeIds) {
    const incoming = graph.incomingCount.get(childNodeId) ?? 0;
    const outgoing = graph.outgoingCount.get(childNodeId) ?? 0;
    if (
      incoming > 1 ||
      outgoing > 1 ||
      (childNodeId !== entryNodeId && incoming !== 1) ||
      (childNodeId !== exitNodeId && outgoing !== 1)
    ) {
      const childNode = nodesById.get(childNodeId);
      issues.push({
        severity: "error",
        code: "LOOP_BODY_NODE_DEGREE_INVALID",
        message: `循环内部节点 ${childNode?.displayName || childNodeId} 不符合线性链入出度要求`,
        nodeId: childNodeId,
      });
    }
  }

  if (entryNodeId) {
    const reachable = traverseNodeIds(entryNodeId, graph.adjacency);
    if (reachable.size !== childNodeIds.length) {
      issues.push({
        severity: "error",
        code: "LOOP_BODY_NOT_CONNECTED",
        message: `循环节点 ${loopNode.displayName || loopNode.id} 内部节点必须全部连通`,
        nodeId: loopNode.id,
      });
    }
  }
};

// ====================== 代码节点校验 ======================

/**
 * 允许执行的脚本 ID 白名单。
 *
 * 列表中每个值对应 executor 端注册的可执行脚本名称，
 * 不在白名单中的 script_id 会直接被拒绝，防止未注册脚本被注入执行。
 */
const allowedScriptIds = new Set([
  "code_echo_inputs",           // 回显输入——将输入参数原样返回，用于调试
  "code_opening_plus_0p1",     // 开合度 +0.1——在末端执行器当前开合度基础上增加 0.1
  "code_opening_minus_0p1",    // 开合度 -0.1——在末端执行器当前开合度基础上减少 0.1
  "code_move_end_effector",    // 移动末端——根据输入参数控制末端执行器到目标位置
]);

type ValidateCodeNodeParamsArgs = {
  dag: WorkflowDag;
  node: WorkflowNode;
  displayName: string;
  nodeDefinitions: Map<string, WorkflowNodeDefinition>;
  issues: DagValidationIssue[];
};

/**
 * 代码节点参数校验入口——协调 script_id、输入映射和输出变量三个子校验。
 */
const validateCodeNodeParams = ({
  dag,
  node,
  displayName,
  nodeDefinitions,
  issues,
}: ValidateCodeNodeParamsArgs): void => {
  // 5.1 script_id 必填 + 白名单校验
  const scriptId = node.params.script_id;
  if (typeof scriptId !== "string" || !scriptId.trim()) {
    issues.push({
      severity: "error",
      code: "CODE_NODE_MISSING_SCRIPT_ID",
      message: `代码节点 ${displayName} 缺少代码名称`,
      nodeId: node.id,
    });
  } else if (!allowedScriptIds.has(scriptId.trim())) {
    issues.push({
      severity: "error",
      code: "CODE_NODE_INVALID_SCRIPT_ID",
      message: `代码节点 ${displayName} 的代码名称不在白名单中`,
      nodeId: node.id,
    });
  }

  // 5.2 输入映射校验（名称、类型、变量引用）
  validateCodeInputMappings({
    dag,
    node,
    displayName,
    nodeDefinitions,
    issues,
  });

  // 5.3 输出变量校验（名称、类型）
  validateCodeOutputVariables({ node, displayName, issues });
};

/**
 * 校验代码节点的输入映射。
 *
 * 校验项目：
 * - 整体必须是数组
 * - 每项必须是对象（空白行跳过）
 * - 参数名不能为空、不能含 "."
 * - 参数名不能重复
 * - 类型必须是合法的 WorkflowDataType
 * - variable_ref 不能为空
 * - variable_ref 必须引用上游节点（不能引用自身或下游）
 * - 声明的类型必须与上游变量实际类型一致
 */
const validateCodeInputMappings = ({
  dag,
  node,
  displayName,
  nodeDefinitions,
  issues,
}: ValidateCodeNodeParamsArgs): void => {
  const rawRows = node.params.input_mappings;
  if (rawRows === undefined || rawRows === null) {
    return;
  }

  // 整体必须是数组
  if (!Array.isArray(rawRows)) {
    issues.push({
      severity: "error",
      code: "CODE_NODE_INPUT_MAPPINGS_NOT_ARRAY",
      message: `代码节点 ${displayName} 的输入映射必须是数组`,
      nodeId: node.id,
    });
    return;
  }

  // 构建上游变量索引：reference → variable，用于快速查找和类型匹配
  const availableVariables = new Map(
    buildAvailableWorkflowVariables(dag, node.id, nodeDefinitions).map((item) => [
      item.reference,
      item,
    ]),
  );

  const seenNames = new Set<string>();
  rawRows.forEach((row, index) => {
    // 每项必须是对象
    if (!isRecord(row)) {
      issues.push({
        severity: "error",
        code: "CODE_NODE_INPUT_MAPPING_NOT_OBJECT",
        message: `代码节点 ${displayName} 的第 ${index + 1} 条输入映射必须是对象`,
        nodeId: node.id,
      });
      return;
    }

    // 空白行跳过
    if (isBlankCodeInputMapping(row)) {
      return;
    }

    const name = readString(row.name);
    const type = normalizeWorkflowDataType(row.type);
    const variableRef = readString(row.variable_ref ?? row.variableRef);

    // 参数名合法性 + 禁止 "."
    validateCodeVariableName({
      name,
      displayName,
      nodeId: node.id,
      rowLabel: `第 ${index + 1} 条输入映射参数名`,
      issueCode: "CODE_NODE_INPUT_NAME_INVALID",
      issues,
    });

    // 参数名去重
    if (name) {
      if (seenNames.has(name)) {
        issues.push({
          severity: "error",
          code: "CODE_NODE_DUPLICATE_INPUT_NAME",
          message: `代码节点 ${displayName} 的输入参数名重复: ${name}`,
          nodeId: node.id,
        });
      }
      seenNames.add(name);
    }

    // 类型合法性
    if (!type) {
      issues.push({
        severity: "error",
        code: "CODE_NODE_INPUT_TYPE_INVALID",
        message: `代码节点 ${displayName} 的输入参数 ${name || index + 1} 类型无效`,
        nodeId: node.id,
      });
    }

    // variable_ref 为空检查
    const variable = availableVariables.get(variableRef);
    if (!variableRef) {
      issues.push({
        severity: "error",
        code: "CODE_NODE_INPUT_VARIABLE_EMPTY",
        message: `代码节点 ${displayName} 的输入参数 ${name || index + 1} 未选择节点变量`,
        nodeId: node.id,
      });
      return;
    }

    // variable_ref 必须引用上游节点
    if (!variable) {
      issues.push({
        severity: "error",
        code: "CODE_NODE_INPUT_VARIABLE_NOT_UPSTREAM",
        message: `代码节点 ${displayName} 的输入参数 ${name || index + 1} 只能引用上游节点变量`,
        nodeId: node.id,
      });
      return;
    }

    // 类型必须与上游变量实际类型一致
    if (type && variable.output.type !== type) {
      issues.push({
        severity: "error",
        code: "CODE_NODE_INPUT_TYPE_MISMATCH",
        message: `代码节点 ${displayName} 的输入参数 ${name || index + 1} 类型与节点变量不匹配`,
        nodeId: node.id,
      });
    }
  });
};

/**
 * 校验代码节点的输出变量。
 *
 * 校验项目：
 * - 整体必须是数组
 * - 每项必须是对象（空白行跳过）
 * - 变量名不能为空、不能含 "."
 * - 变量名不能重复
 * - 类型必须是合法的 WorkflowDataType
 */
const validateCodeOutputVariables = ({
  node,
  displayName,
  issues,
}: Pick<ValidateCodeNodeParamsArgs, "node" | "displayName" | "issues">): void => {
  const rawRows = node.params.output_variables;
  if (rawRows === undefined || rawRows === null) {
    return;
  }

  // 整体必须是数组
  if (!Array.isArray(rawRows)) {
    issues.push({
      severity: "error",
      code: "CODE_NODE_OUTPUT_VARIABLES_NOT_ARRAY",
      message: `代码节点 ${displayName} 的输出变量必须是数组`,
      nodeId: node.id,
    });
    return;
  }

  const seenNames = new Set<string>();
  rawRows.forEach((row, index) => {
    // 每项必须是对象
    if (!isRecord(row)) {
      issues.push({
        severity: "error",
        code: "CODE_NODE_OUTPUT_VARIABLE_NOT_OBJECT",
        message: `代码节点 ${displayName} 的第 ${index + 1} 条输出变量必须是对象`,
        nodeId: node.id,
      });
      return;
    }

    // 空白行跳过
    if (isBlankCodeOutputVariable(row)) {
      return;
    }

    const name = readString(row.name);

    // 变量名合法性
    validateCodeVariableName({
      name,
      displayName,
      nodeId: node.id,
      rowLabel: `第 ${index + 1} 条输出变量名`,
      issueCode: "CODE_NODE_OUTPUT_NAME_INVALID",
      issues,
    });

    // 变量名去重
    if (name) {
      if (seenNames.has(name)) {
        issues.push({
          severity: "error",
          code: "CODE_NODE_DUPLICATE_OUTPUT_NAME",
          message: `代码节点 ${displayName} 的输出变量名重复: ${name}`,
          nodeId: node.id,
        });
      }
      seenNames.add(name);
    }

    // 类型合法性
    if (!normalizeWorkflowDataType(row.type)) {
      issues.push({
        severity: "error",
        code: "CODE_NODE_OUTPUT_TYPE_INVALID",
        message: `代码节点 ${displayName} 的输出变量 ${name || index + 1} 类型无效`,
        nodeId: node.id,
      });
    }
  });
};

/**
 * 校验代码节点的变量名（输入参数名或输出变量名通用）。
 *
 * 规则：
 * - 不能为空
 * - 不能包含 "."（会影响 JSONPath 变量引用解析）
 */
const validateCodeVariableName = ({
  name,
  displayName,
  nodeId,
  rowLabel,
  issueCode,
  issues,
}: {
  name: string;
  displayName: string;
  nodeId: string;
  rowLabel: string;
  issueCode: string;
  issues: DagValidationIssue[];
}): void => {
  if (!name) {
    issues.push({
      severity: "error",
      code: issueCode,
      message: `代码节点 ${displayName} 的${rowLabel}不能为空`,
      nodeId,
    });
    return;
  }
  if (name.includes(".")) {
    issues.push({
      severity: "error",
      code: issueCode,
      message: `代码节点 ${displayName} 的${rowLabel}不能包含 "."`,
      nodeId,
    });
  }
};

/** 安全读取字符串值，非字符串类型返回空串 */
const readString = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** 判断一个值是否为纯对象（非 null、非数组） */
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
