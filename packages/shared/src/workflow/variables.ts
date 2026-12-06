/**
 * 工作流变量系统——代码节点的上下游变量映射和变量发现。
 *
 * ## 核心概念
 *
 * ### 变量引用格式
 * 变量引用采用 JSONPath 风格字符串，格式为：
 * ```
 * $.variables.{nodeDisplayName}.detail.outputs.{outputName}
 * ```
 * 例如 `$.variables.调整位姿1.detail.outputs.target_pose` 表示
 * 引用"调整位姿1"节点输出的 `target_pose` 变量。
 *
 * ### 上游变量发现
 * 代码节点通过 `buildAvailableWorkflowVariables()` 从 DAG 的邻接关系中
 * 反向遍历，收集所有上游节点的输出变量，供用户在配置面板中选择。
 *
 * ### 变量类型体系
 * 使用 WorkflowDataType（string | integer | number | boolean | time | object | array）
 * 作为标准类型体系，与 OutputVariable.type 的宽类型体系（含 pose/image/pointcloud）区分，
 * 代码节点只支持标准类型。
 */

import type { OutputVariable, WorkflowDag, WorkflowNode, WorkflowNodeDefinition } from "./types.js";
import { conditionPublicOutputs } from "./condition.js";

/**
 * 工作流标准数据类型（代码节点输入/输出支持的 7 种基础类型）。
 *
 * 注意：此类型是 OutputVariable.type 的子集，不包含 pose、image、pointcloud
 * 这些领域特定类型。
 */
export type WorkflowDataType =
  | "string"
  | "integer"
  | "number"
  | "boolean"
  | "time"
  | "object"
  | "array";

/**
 * 代码节点输入映射——将上游节点的某个输出变量绑定到代码脚本的一个输入参数上。
 *
 * 字段对应关系：
 * - `name`        → 代码脚本中接收该值的参数名
 * - `type`        → 参数类型（需与上游输出变量类型一致）
 * - `variable_ref` → 上游变量的引用路径（如 `$.variables.调整位姿1.detail.outputs.target_pose`）
 */
export interface CodeInputMapping {
  /** 输入参数名（在脚本中使用的变量名） */
  name: string;
  /** 参数类型 */
  type: WorkflowDataType;
  /** 上游变量引用路径 */
  variable_ref: string;
}

/**
 * 代码节点输出变量——脚本执行完后对外暴露的数据项。
 *
 * 这些输出变量会被注册为节点的 public outputs，供更下游的节点引用。
 */
export interface CodeOutputVariable {
  /** 输出变量名 */
  name: string;
  /** 输出变量类型 */
  type: WorkflowDataType;
}

/**
 * 工作流变量引用——`buildAvailableWorkflowVariables()` 的返回项。
 *
 * 描述一个上游变量在 DAG 上下文中的完整信息，包括来源节点、输出定义
 * 和标准化的引用路径，供代码节点配置面板的变量选择器使用。
 */
export interface WorkflowVariableReference {
  /** 来源类别：system = 系统变量（时间戳、执行 ID），node = 上游节点输出 */
  sourceKind: "system" | "node";
  /** 来源节点 ID（系统变量为空） */
  sourceNodeId?: string;
  /** 来源展示名称（节点 displayName 或 "系统变量"） */
  sourceName: string;
  /** 输出变量定义（名称、类型、标签） */
  output: OutputVariable;
  /** 标准化引用路径（JSONPath 格式） */
  reference: string;
}

/** 所有合法的 WorkflowDataType 值（只读） */
export const workflowDataTypeValues: readonly WorkflowDataType[] = [
  "string",
  "integer",
  "number",
  "boolean",
  "time",
  "object",
  "array",
] as const;

/** WorkflowDataType 到 UI 展示标签的映射 */
export const workflowDataTypeLabels: Record<WorkflowDataType, string> = {
  string: "String",
  integer: "Integer",
  number: "Number",
  boolean: "Boolean",
  time: "Time",
  object: "Object",
  array: "Array",
};

/**
 * 类型别名映射表——支持多种写法归一化为标准 WorkflowDataType。
 * 例如 "String"、"string" 都映射为 "string"。
 */
const workflowDataTypeAlias = new Map<string, WorkflowDataType>(
  workflowDataTypeValues.flatMap((value) => [
    [value, value],
    [workflowDataTypeLabels[value], value],
    [workflowDataTypeLabels[value].toLowerCase(), value],
  ]),
);

/**
 * 末端执行器控制节点对外暴露的公共输出变量。
 *
 * 这些输出由 executor 在执行 `control_end_effector_skill` 后自动写入 detail，
 * 下游节点（如代码节点）可引用这些变量做后续逻辑判断。
 */
const endEffectorPublicOutputs: OutputVariable[] = [
  {
    name: "actual_openness",
    type: "array",
    label: "末端实际开合度",
    description: "末端控制完成后的实际开合度数组。",
  },
  {
    name: "target_end",
    type: "string",
    label: "目标末端",
    description: "本次末端控制使用的 GDK 末端分组。",
  },
  {
    name: "end_effector_type",
    type: "string",
    label: "末端型号",
    description: "本次末端控制使用或推断出的末端执行器类型。",
  },
  {
    name: "left_opening",
    type: "number",
    label: "左末端开合度",
    description: "左末端请求开合度；单右末端控制时为空。",
  },
  {
    name: "right_opening",
    type: "number",
    label: "右末端开合度",
    description: "右末端请求开合度；单左末端控制时为空。",
  },
  {
    name: "left_end_effector_type",
    type: "string",
    label: "左末端型号",
    description: "左末端执行器型号；单右末端控制时为空。",
  },
  {
    name: "right_end_effector_type",
    type: "string",
    label: "右末端型号",
    description: "右末端执行器型号；单左末端控制时为空。",
  },
];

/**
 * 系统变量——由 executor 自动注入，所有节点（包括第一个）都可引用。
 *
 * 引用路径前缀：`$.variables.system.detail.outputs.{name}`
 */
const systemVariableOutputs: OutputVariable[] = [
  {
    name: "timestamp",
    type: "time",
    label: "执行时间",
    description: "executor 进程开始调度该 Taskflow 时的 UTC 时间。",
  },
  {
    name: "app_execution_id",
    type: "string",
    label: "执行 ID",
    description: "本次 Taskflow 的 app_execution_id。",
  },
];

const timerPublicOutputs: OutputVariable[] = [
  { name: "duration", type: "number", label: "等待时长" },
  { name: "elapsed_seconds", type: "number", label: "实际等待时长" },
];

const loopPublicOutputs: OutputVariable[] = [
  { name: "contract_version", type: "integer", label: "循环变量契约版本" },
  { name: "loop_mode", type: "string", label: "循环模式" },
  { name: "iteration_max", type: "integer", label: "循环次数" },
  { name: "completed_iterations", type: "integer", label: "已完成循环次数" },
  { name: "iteration_results", type: "array", label: "循环迭代结果" },
  { name: "iterations", type: "array", label: "循环迭代详情" },
  { name: "last_iteration", type: "object", label: "最后一次迭代详情" },
];

/**
 * 将任意字符串归一化为标准 WorkflowDataType，不匹配则返回 null。
 *
 * 支持以下写法：
 * - 标准值："string"、"integer"、"number"、"boolean"、"time"、"object"、"array"
 * - 首字母大写："String"、"Integer"、...
 * - 全小写英文标签："string"、"integer"、...
 */
export const normalizeWorkflowDataType = (value: unknown): WorkflowDataType | null => {
  if (typeof value !== "string") {
    return null;
  }

  return workflowDataTypeAlias.get(value.trim()) ?? null;
};

/** 判断一个值是否为合法的 WorkflowDataType */
export const isWorkflowDataType = (value: unknown): value is WorkflowDataType =>
  normalizeWorkflowDataType(value) !== null;

/**
 * 从节点 params 中规范化提取代码输入映射。
 *
 * 处理逻辑：
 * 1. 从 `params.input_mappings` 读取原始数组
 * 2. 过滤掉非对象和空白行
 * 3. 补齐缺失字段（type 默认 "string"）
 * 4. 兼容 `variable_ref` 和 `variableRef` 两种字段名
 */
export const normalizeCodeInputMappings = (params: Record<string, unknown>): CodeInputMapping[] => {
  const rows = Array.isArray(params.input_mappings) ? params.input_mappings : [];
  return rows
    .filter(isRecord)
    .filter((row) => !isBlankCodeInputMapping(row))
    .map((row) => ({
      name: readString(row.name),
      type: normalizeWorkflowDataType(row.type) ?? "string",
      variable_ref: readString(row.variable_ref ?? row.variableRef),
    }));
};

/**
 * 从节点 params 中规范化提取代码输出变量。
 *
 * 处理逻辑同 `normalizeCodeInputMappings`，但不涉及 variable_ref 字段。
 */
export const normalizeCodeOutputVariables = (
  params: Record<string, unknown>,
): CodeOutputVariable[] => {
  const rows = Array.isArray(params.output_variables) ? params.output_variables : [];
  return rows
    .filter(isRecord)
    .filter((row) => !isBlankCodeOutputVariable(row))
    .map((row) => ({
      name: readString(row.name),
      type: normalizeWorkflowDataType(row.type) ?? "string",
    }));
};

/**
 * 将代码节点的输出变量转换为标准 OutputVariable 格式。
 *
 * 用于注册代码节点对外暴露的输出契约，使下游节点可以引用。
 */
export const codeOutputVariablesToWorkflowOutputs = (
  params: Record<string, unknown>,
): OutputVariable[] =>
  normalizeCodeOutputVariables(params).map((output) => ({
    name: output.name,
    type: output.type,
    label: output.name,
    description: "代码节点声明的业务输出变量。",
  }));

/**
 * 获取节点的对外输出变量列表。
 *
 * 不同节点类型的输出来源不同：
 * - `action.script_skill`         → 从 params.output_variables 动态提取
 * - `action.control_end_effector_skill` → 合并数据库定义 + endEffectorPublicOutputs
 * - 其他节点                      → 代码节点和末端控制节点外的节点暂不暴露 public outputs
 *
 * @param node        - 工作流节点
 * @param definition  - 节点定义（可选，用于获取数据库配置的 outputs）
 */
export const getPublicWorkflowNodeOutputs = (
  node: WorkflowNode,
  definition?: WorkflowNodeDefinition,
): OutputVariable[] => {
  if (node.type === "logic.timer") {
    return timerPublicOutputs;
  }

  if (node.type === "logic.loop") {
    return loopPublicOutputs;
  }

  if (node.type === "logic.condition") {
    return conditionPublicOutputs;
  }

  if (node.type === "action.script_skill") {
    return codeOutputVariablesToWorkflowOutputs(node.params);
  }

  if (node.type === "action.control_end_effector_skill") {
    // 取数据库中配置的 outputs 与内置 outputs 的交集 + 补集，确保公共输出完整
    const publicOutputNames = new Set(endEffectorPublicOutputs.map((output) => output.name));
    const configuredOutputs = (definition?.outputs ?? node.outputs ?? []).filter((output) =>
      publicOutputNames.has(output.name),
    );
    if (configuredOutputs.length === 0) {
      return endEffectorPublicOutputs;
    }

    // 合并：配置中的优先，补上内置但未配置的
    const existingNames = new Set(configuredOutputs.map((output) => output.name));
    return [
      ...configuredOutputs,
      ...endEffectorPublicOutputs.filter((output) => !existingNames.has(output.name)),
    ];
  }

  // 节点变量是给下游编排使用的业务契约，不等同于每个节点都会写入的运行 detail。
  return [];
};

/**
 * 构建当前节点可用的上游变量列表。
 *
 * 算法流程：
 * 1. 收集所有上游节点 ID（从当前节点沿边反向 BFS）
 * 2. 从系统变量开始（timestamp、app_execution_id）
 * 3. 遍历 DAG 中所有属于上游的节点，调用 `getPublicWorkflowNodeOutputs()` 收集输出
 * 4. 为每个输出生成 `$.variables.{displayName}.detail.outputs.{name}` 格式的引用路径
 *
 * @param dag            - 工作流 DAG
 * @param currentNodeId  - 当前节点 ID（以此节点为终点查找上游）
 * @param nodeDefinitions - 节点定义列表或 Map
 * @returns 可用的变量引用列表（系统变量 + 上游节点输出）
 */
export const buildAvailableWorkflowVariables = (
  dag: WorkflowDag,
  currentNodeId: string,
  nodeDefinitions?: WorkflowNodeDefinition[] | Map<string, WorkflowNodeDefinition>,
): WorkflowVariableReference[] => {
  const definitionsByType = normalizeDefinitions(nodeDefinitions);
  const upstreamNodeIds = collectUpstreamNodeIds(dag, currentNodeId);

  // 系统变量始终可用
  const references: WorkflowVariableReference[] = systemVariableOutputs.map((output) => ({
    sourceKind: "system",
    sourceName: "系统变量",
    output,
    reference: `$.variables.system.detail.outputs.${output.name}`,
  }));

  // 上游节点的公共输出变量
  for (const node of dag.nodes) {
    if (!upstreamNodeIds.has(node.id) && !isChildOfUpstreamLoop(node, upstreamNodeIds)) {
      continue;
    }

    const outputs = getPublicWorkflowNodeOutputs(node, definitionsByType.get(node.type));
    for (const output of outputs) {
      references.push({
        sourceKind: "node",
        sourceNodeId: node.id,
        sourceName: node.displayName || node.id,
        output,
        reference: `$.variables.${node.displayName || node.id}.detail.outputs.${output.name}`,
      });
    }
  }

  return references;
};

const isChildOfUpstreamLoop = (
  node: WorkflowNode,
  upstreamNodeIds: Set<string>,
): boolean => Boolean(node.ui.parentNode && upstreamNodeIds.has(node.ui.parentNode));

/**
 * 判断一条代码输入映射是否为空（三个字段都没有有效值）。
 *
 * 空行在保存和校验时会被跳过，允许用户在 UI 中保留未填完的行。
 */
export const isBlankCodeInputMapping = (row: Record<string, unknown>): boolean =>
  !readString(row.name) &&
  !readString(row.type) &&
  !readString(row.variable_ref ?? row.variableRef);

/**
 * 判断一条代码输出变量是否为空（两个字段都没有有效值）。
 */
export const isBlankCodeOutputVariable = (row: Record<string, unknown>): boolean =>
  !readString(row.name) && !readString(row.type);

// ====================== 内部工具函数 ======================

/**
 * 收集当前节点的所有上游节点 ID（从当前节点沿边反向 BFS）。
 *
 * 构建反向邻接表后从 currentNodeId 出发向上游遍历，
 * 返回的 Set 不包含 currentNodeId 自身。
 */
const collectUpstreamNodeIds = (dag: WorkflowDag, currentNodeId: string): Set<string> => {
  const nodesById = new Map(dag.nodes.map((node) => [node.id, node]));
  // 构建反向邻接表：target → [source1, source2, ...]
  const reverseAdjacency = new Map<string, string[]>();
  for (const node of dag.nodes) {
    reverseAdjacency.set(node.id, []);
  }

  for (const edge of dag.edges) {
    if (!reverseAdjacency.has(edge.target) || !reverseAdjacency.has(edge.source)) {
      continue;
    }
    reverseAdjacency.get(edge.target)?.push(edge.source);
  }

  // 反向 BFS
  const visited = new Set<string>();
  const currentNode = nodesById.get(currentNodeId);
  const stack = [...(reverseAdjacency.get(currentNodeId) ?? [])];
  if (currentNode?.ui.parentNode) {
    stack.push(...(reverseAdjacency.get(currentNode.ui.parentNode) ?? []));
  }
  while (stack.length > 0) {
    const nodeId = stack.pop();
    if (!nodeId || visited.has(nodeId)) {
      continue;
    }
    visited.add(nodeId);
    for (const upstreamNodeId of reverseAdjacency.get(nodeId) ?? []) {
      stack.push(upstreamNodeId);
    }
  }
  return visited;
};

/**
 * 将节点定义统一为 Map<type, definition> 格式，兼容数组和 Map 两种入参。
 */
const normalizeDefinitions = (
  definitions?: WorkflowNodeDefinition[] | Map<string, WorkflowNodeDefinition>,
): Map<string, WorkflowNodeDefinition> => {
  if (!definitions) {
    return new Map();
  }
  if (definitions instanceof Map) {
    return definitions;
  }
  return new Map(definitions.map((definition) => [definition.type, definition]));
};

const readString = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
