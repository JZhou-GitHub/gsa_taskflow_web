/**
 * Taskflow YAML 生成器——将内部 DAG 转成机器人执行器可识别的 Taskflow YAML。
 *
 * ## 设计原则
 *
 * - **纯 TypeScript 实现**：不依赖任何第三方 YAML 库，保证 Electron 打包兼容性和格式化控制
 * - **拓扑顺序输出**：依赖 `validateWorkflowDag()` 的拓扑排序结果，保证 YAML 中节点按执行顺序排列
 * - **校验先于生成**：YAML 生成前会先调用 `validateWorkflowDag()`，不通过则抛错
 */

import type { GenerateTaskflowYamlOptions, WorkflowDag, WorkflowNode } from "./types.js";
import { validateWorkflowDag } from "./validation.js";
import { normalizeCodeInputMappings, normalizeCodeOutputVariables } from "./variables.js";

/** YAML 标量类型：字符串、数字、布尔、null */
type YamlScalar = string | number | boolean | null;
/** YAML 对象类型 */
type YamlObject = { [key: string]: YamlValue };
/** YAML 值类型：标量、数组或对象（递归） */
type YamlValue = YamlScalar | YamlValue[] | YamlObject;

// ====================== 主入口 ======================

/**
 * 将内部 DAG 转成机器人 taskflow YAML。
 *
 * 当前 YAML 生成器只覆盖一期主链路（顺序执行）；条件、并行、循环的
 * 完整执行语义会继续扩展在这里。
 *
 * @param dag     - 工作流 DAG
 * @param options - 生成选项（名称、执行 ID、节点定义等）
 * @returns 格式化的 YAML 字符串
 * @throws 如果 DAG 校验不通过，抛出包含所有错误信息的 Error
 */
export const generateTaskflowYaml = (
  dag: WorkflowDag,
  options: GenerateTaskflowYamlOptions = {},
): string => {
  // YAML 生成前必须通过校验——校验不通过直接抛错，不尝试生成可能无法执行的内容
  const validation = validateWorkflowDag(dag, { nodeDefinitions: options.nodeDefinitions });
  if (!validation.valid) {
    const message = validation.issues
      .filter((issue) => issue.severity === "error")
      .map((issue) => issue.message)
      .join("; ");
    throw new Error(message || "DAG 校验失败");
  }

  const nodesById = new Map(dag.nodes.map((node) => [node.id, node]));

  // 构建 DAG 节点 ID → YAML taskflow 节点 ID 的映射
  // YAML 中的节点 ID 使用 displayName（对操作人员更友好），displayName 在 DAG 内已保证唯一且不含 "."
  const taskflowNodeIds = new Map(dag.nodes.map((node) => [node.id, getTaskflowNodeId(node)]));

  // 查找起始节点，用于 YAML 的 start_node 字段
  const startNode = dag.nodes.find((node) => node.type === "special.start");

  // 按顶层拓扑顺序输出；循环内部节点仍按原 GSA flat shape 输出到顶层 nodes。
  const orderedNodes = validation.topoNodeIds.flatMap((nodeId) => {
    const node = nodesById.get(nodeId);
    if (!node) {
      return [];
    }

    if (node.type === "logic.loop") {
      return [node, ...getOrderedLoopChildren(dag, node)];
    }

    return [node];
  });
  const nodes = orderedNodes.map((node) => toTaskflowYamlNode(node, dag));

  // 将 DAG 边转换为 YAML transition 列表（outcome 固定为 "success"）
  const transitions = dag.edges.map((edge) => ({
    from: taskflowNodeIds.get(edge.source) ?? edge.source,
    outcome: "success",
    to: taskflowNodeIds.get(edge.target) ?? edge.target,
  }));

  // 序列化为 YAML 字符串（末尾加换行符，符合 YAML 文件惯例）
  return `${stringifyYaml({
    start_node: startNode ? getTaskflowNodeId(startNode) : "",
    app_execution_id: options.executionId ?? options.name ?? "workflow",
    nodes,
    transitions,
  })}\n`;
};

// ====================== 节点映射 ======================

/**
 * 获取节点在 YAML 中的 ID。
 * 使用 displayName 而非内部 UUID，让 YAML 对操作人员更友好。
 */
const getTaskflowNodeId = (node: WorkflowNode): string => node.displayName || node.id;

/**
 * 将一个 DAG 节点转换为 YAML 中的 node 对象。
 *
 * 映射规则（详见文件头部表格）：
 * - special.start → type: "assign"，空 assignments
 * - special.end   → type: "end"，显式终止节点
 * - logic.loop    → type: "loop"，按原 GSA flat shape 输出 children
 * - logic.timer   → type: "timer"，等待指定秒数后继续
 * - action 节点    → type: "worker"，包含 skill_name、params_template、output_contract
 */
const toTaskflowYamlNode = (node: WorkflowNode, dag: WorkflowDag): YamlObject => {
  const id = getTaskflowNodeId(node);

  if (node.type === "logic.loop") {
    return {
      id,
      type: "loop",
      loop_mode: readStringParam(node.params.loop_mode, "count") || "count",
      children: getOrderedLoopChildren(dag, node).map(getTaskflowNodeId),
      iteration_max: readPositiveIntegerParam(node.params.iteration_max, 3),
    };
  }

  if (node.type === "logic.timer") {
    return {
      id,
      type: "timer",
      timer_mode: readStringParam(node.params.timer_mode, "rel") || "rel",
      duration: readNonNegativeNumberParam(node.params.duration, 0),
    };
  }

  if (node.type === "special.end") {
    return {
      id,
      type: "end",
    };
  }

  if (node.category === "special") {
    return {
      id,
      type: "assign",
      assignments: {},
    };
  }

  if (node.category === "logic") {
    return {
      id,
      type: "assign",
      assignments: toYamlValue(node.params),
    };
  }

  return {
    id,
    type: "worker",
    skill_name: getTaskflowSkillName(node),
    params_template: getTaskflowParamsTemplate(node),
    capture_state_detail: true, // 要求 executor 捕获该 worker 执行的 state detail
    output_var: id,             // executor 将其 detail 写入 $.variables.{id}.detail
    output_contract: {
      required_paths: [`$.variables.${id}.detail`],
    },
  };
};

/**
 * 从节点 type 中提取 skill_name。
 * 约定：action 节点的 type 格式为 "action.{skill_name}"，
 * 如果有前缀则去掉 "action."，否则保留原值。
 */
const getTaskflowSkillName = (node: WorkflowNode): string =>
  node.type.startsWith("action.") ? node.type.slice("action.".length) : node.type;

const getOrderedLoopChildren = (dag: WorkflowDag, loopNode: WorkflowNode): WorkflowNode[] => {
  const children = dag.nodes.filter((node) => node.ui.parentNode === loopNode.id);
  if (children.length <= 1) {
    return children;
  }

  const childIds = new Set(children.map((node) => node.id));
  const childrenById = new Map(children.map((node) => [node.id, node]));
  const incomingCount = new Map(children.map((node) => [node.id, 0]));
  const nextBySource = new Map<string, string>();
  for (const edge of dag.edges) {
    if (!childIds.has(edge.source) || !childIds.has(edge.target)) {
      continue;
    }
    incomingCount.set(edge.target, (incomingCount.get(edge.target) ?? 0) + 1);
    if (!nextBySource.has(edge.source)) {
      nextBySource.set(edge.source, edge.target);
    }
  }

  const entryNode = children.find((node) => (incomingCount.get(node.id) ?? 0) === 0);
  if (!entryNode) {
    return children;
  }

  const ordered: WorkflowNode[] = [];
  const visited = new Set<string>();
  let currentNodeId: string | undefined = entryNode.id;
  while (currentNodeId && !visited.has(currentNodeId)) {
    const child = childrenById.get(currentNodeId);
    if (!child) {
      break;
    }
    ordered.push(child);
    visited.add(currentNodeId);
    currentNodeId = nextBySource.get(currentNodeId);
  }

  return ordered.length === children.length ? ordered : children;
};

/**
 * 根据节点类型分派到对应的 params_template 构建函数。
 */
const getTaskflowParamsTemplate = (node: WorkflowNode): YamlValue => {
  if (node.type === "action.motion_plan_skill") {
    return buildMotionPlanParamsTemplate(node.params);
  }

  if (node.type === "action.control_end_effector_skill") {
    return buildEndEffectorParamsTemplate(node.params);
  }

  if (node.type === "action.force_control_skill") {
    return buildForceControlParamsTemplate(node.params);
  }

  if (node.type === "action.qr_pose_skill") {
    return buildQrPoseParamsTemplate(node.params);
  }

  if (node.type === "action.script_skill") {
    return buildScriptParamsTemplate(node.params);
  }

  // 未知 action 类型：保持原样输出，避免数据丢失
  return toYamlValue(node.params);
};

// ====================== 常量与映射表 ======================

/**
 * 各身体部位的动作数据默认值（全零向量）。
 * 当用户未指定 targetPose 时使用，避免空值导致执行器异常。
 */
const motionPoseFallbacks: Record<string, number[]> = {
  left_arm: [0, 0, 0, 0, 0, 0, 0],   // 左臂 7 个自由度
  right_arm: [0, 0, 0, 0, 0, 0, 0],  // 右臂 7 个自由度
  waist: [0, 0, 0, 0, 0],             // 腰部 5 个自由度
};

/**
 * 运动控制类型别名映射——兼容新旧两种命名风格。
 * - 旧风格（小写下划线）：absolute_pose → ABS_POSE
 * - 标准风格：ABS_POSE → ABS_POSE（直通）
 */
const motionControlTypeAliases: Record<string, string> = {
  absolute_pose: "ABS_POSE",
  relative_pose: "DELTA_POSE",
  absolute_joint: "ABS_JOINT",
  ABS_POSE: "ABS_POSE",
  DELTA_POSE: "DELTA_POSE",
  ABS_JOINT: "ABS_JOINT",
};

/** 运动速度下发范围：0.001 ~ 0.1（GDK velocity 单位） */
const motionSpeedMin = 0.001;
const motionSpeedMax = 0.1;
const motionUiSpeedMin = 0.1;
const motionUiSpeedMax = 1;
const defaultMotionSpeed = 0.05;      // 默认速度 = 最大速度的 50%
const defaultMotionTimeout = 50;       // 默认超时 50 秒

/** 末端执行器默认参数 */
const defaultEndEffectorOpening = 0.5;       // 默认开合度 50%
const defaultEndEffectorTimeout = 20;         // 默认超时 20 秒
const defaultEndEffectorPostWaitSeconds = 1;  // 默认指令后等待 1 秒

/** 力控节点默认参数；v1 只生成协议，不代表 executor 已开放真机力控。 */
const defaultForceControlDeltaXyz = [0, 0, 1];
const defaultForceControlThreshold = 10;
const defaultForceControlTimeout = 50;
const defaultForceControlHz = 50;
const defaultForceControlStep = 0.01;

/** 脚本节点默认超时 50 秒 */
const defaultScriptTimeout = 50;

/**
 * 末端目标别名映射——兼容各种写法归一化到 left_tool / right_tool / dual_tool。
 */
const endEffectorTargetAliases: Record<string, "left_tool" | "right_tool" | "dual_tool"> = {
  left: "left_tool",
  left_end: "left_tool",
  left_tool: "left_tool",
  "左末端": "left_tool",
  right: "right_tool",
  right_end: "right_tool",
  right_tool: "right_tool",
  "右末端": "right_tool",
  dual: "dual_tool",
  both: "dual_tool",
  dual_tool: "dual_tool",
  "双末端": "dual_tool",
};

// ====================== params_template 构建 ======================

/**
 * 构建运动规划节点的 params_template。
 *
 * 支持两种参数格式：
 * 1. **统一格式**（新）：bodyPart + controlMode + targetPose，只生成单个身体部位的参数
 * 2. **分部位格式**（旧）：left_arm_XXX/right_arm_XXX/waist_XXX，每个部位独立配置
 *
 * 速度归一化逻辑（readMotionSpeedParam）：
 * - UI 保存 0.1~1 的滑条值，生成 YAML 时线性映射到 GDK velocity 0.01~0.1
 * - 兼容旧数据里已经保存为 0.001~0.1 的 GDK velocity，直接透传到 executor
 * - value > 1 → 使用最大 GDK velocity 0.1
 */
const buildMotionPlanParamsTemplate = (params: Record<string, unknown>): YamlObject => {
  // 判断是分部位格式还是统一格式
  const hasPlatformStyleParams = [
    "left_arm_control_type",
    "left_arm_action_data",
    "right_arm_control_type",
    "right_arm_action_data",
    "waist_control_type",
    "waist_action_data",
    "speed",
    "timeout",
  ].some((key) => params[key] !== undefined);

  const result: YamlObject = {};

  if (!hasPlatformStyleParams && typeof params.bodyPart === "string") {
    // 统一格式：生成单个身体部位的参数块
    const bodyPart = normalizeMotionBodyPart(params.bodyPart);
    result[bodyPart] = {
      control_type: normalizeMotionControlType(params.controlMode, "ABS_POSE"),
      action_data: parseMotionActionData(params.targetPose, motionPoseFallbacks[bodyPart]),
    };
  } else {
    // 分部位格式：为每个启用的部位生成独立参数块
    // 注意：右臂和腰部的默认控制类型为 ABS_JOINT，左臂为 ABS_POSE
    addMotionBodyPartParams(result, params, "left_arm", "ABS_POSE");
    addMotionBodyPartParams(result, params, "right_arm", "ABS_JOINT");
    addMotionBodyPartParams(result, params, "waist", "ABS_JOINT");
  }

  // 通用参数：速度和超时
  result.speed = readMotionSpeedParam(params.speed, defaultMotionSpeed);
  // timeout 优先使用 timeout 字段（秒），兼容 timeoutMs 字段（毫秒）
  result.timeout = readPositiveNumberParam(
    params.timeout,
    typeof params.timeoutMs === "number" && params.timeoutMs > 0
      ? params.timeoutMs / 1000
      : defaultMotionTimeout,
  );

  return result;
};

/**
 * 构建末端执行器控制节点的 params_template。
 *
 * YAML 字段映射：
 * - target_end         → 目标末端（left_tool / right_tool / dual_tool）
 * - end_effector_type  → 末端型号（空字符串表示由 executor 自动推断）
 * - opening            → 开合度 0~1
 * - timeout            → 超时时间（秒）
 * - post_wait_seconds  → 指令发送后的等待时间（秒），给末端执行器机械响应留出时间
 */
const buildEndEffectorParamsTemplate = (params: Record<string, unknown>): YamlObject => {
  const targetEnd = normalizeEndEffectorTarget(params.target_end ?? params.targetEnd);
  const commonParams: YamlObject = {
    target_end: targetEnd,
    timeout: readPositiveNumberParam(params.timeout, defaultEndEffectorTimeout),
    post_wait_seconds: readNonNegativeNumberParam(
      params.post_wait_seconds ?? params.postWaitSeconds,
      defaultEndEffectorPostWaitSeconds,
    ),
  };

  if (targetEnd === "dual_tool") {
    return {
      ...commonParams,
      left_end_effector_type: readStringParam(
        params.left_end_effector_type ?? params.leftEndEffectorType ?? params.end_effector_type,
        "",
      ),
      left_opening: readEndEffectorOpeningParam(
        params.left_opening ?? params.leftOpening ?? params.opening ?? params.openness,
        defaultEndEffectorOpening,
      ),
      right_end_effector_type: readStringParam(
        params.right_end_effector_type ?? params.rightEndEffectorType ?? params.end_effector_type,
        "",
      ),
      right_opening: readEndEffectorOpeningParam(
        params.right_opening ?? params.rightOpening ?? params.opening ?? params.openness,
        defaultEndEffectorOpening,
      ),
    };
  }

  return {
    ...commonParams,
    end_effector_type: readStringParam(
      readSingleEndEffectorSideParam(
        targetEnd,
        params.left_end_effector_type ?? params.leftEndEffectorType,
        params.right_end_effector_type ?? params.rightEndEffectorType,
      ) ?? params.end_effector_type ?? params.endEffectorType ?? params.target_type,
      "",
    ),
    opening: readEndEffectorOpeningParam(
      readSingleEndEffectorSideParam(
        targetEnd,
        params.left_opening ?? params.leftOpening,
        params.right_opening ?? params.rightOpening,
      ) ?? params.opening ?? params.openness,
      defaultEndEffectorOpening,
    ),
  };
};

/**
 * 构建力控节点的 params_template。
 *
 * v1 先对齐原 GSA YAML 形态，executor 端会显式拒绝未验证真机力控动作。
 * `force_threshold` 只在“移动直到受力”模式参与执行；平滑移动模式输出 null 以保留字段语义。
 */
const buildForceControlParamsTemplate = (params: Record<string, unknown>): YamlObject => {
  const method = normalizeForceControlMethod(params.method);
  return {
    method,
    arm: normalizeForceControlArm(params.arm),
    delta_xyz: readForceControlDeltaXyz(params.delta_xyz),
    force_threshold: method === "move_until_force"
      ? readPositiveNumberParam(params.force_threshold, defaultForceControlThreshold)
      : null,
    timeout_s: readPositiveNumberParam(params.timeout_s, defaultForceControlTimeout),
    control_hz: readIntegerRangeParam(params.control_hz, defaultForceControlHz, 1, 100),
    step: readNumberRangeParam(params.step, defaultForceControlStep, 0.001, 0.05),
  };
};

const buildQrPoseParamsTemplate = (params: Record<string, unknown>): YamlObject => ({
  robot_serial: readStringParam(params.robot_serial, ""),
  project_name: readStringParam(params.project_name, ""),
  map_name: readStringParam(params.map_name, ""),
  initial_photo_point_name: readStringParam(params.initial_photo_point_name, ""),
  arm: readStringParam(params.arm, "left_arm") || "left_arm",
  camera_id: readStringParam(params.camera_id, "hand_left_color") || "hand_left_color",
  timeout: readPositiveNumberParam(params.timeout, 60),
  min_markers: readPositiveIntegerParam(params.min_markers, 3),
  return_to_initial_photo_pose: readBooleanParam(params.return_to_initial_photo_pose, true),
  return_pose_speed: readNumberRangeParam(
    params.return_pose_speed,
    0.03,
    motionSpeedMin,
    motionSpeedMax,
  ),
  return_pose_timeout: readPositiveNumberParam(params.return_pose_timeout, defaultMotionTimeout),
});

/**
 * 构建代码/脚本节点的 params_template。
 *
 * 包含四个字段：
 * - script_id       → 要执行的脚本名称（从白名单中选择）
 * - input_mappings  → 输入参数映射列表（name + type + variable_ref）
 * - output_variables → 输出变量列表（name + type）
 * - timeout         → 超时时间（秒）
 *
 * input_mappings 和 output_variables 会先通过 normalize* 函数清洗，
 * 过滤空行并补齐缺失字段。
 */
const buildScriptParamsTemplate = (params: Record<string, unknown>): YamlObject => ({
  script_id: readStringParam(params.script_id, "code_echo_inputs") || "code_echo_inputs",
  input_mappings: normalizeCodeInputMappings(params).map((mapping) => ({
    name: mapping.name,
    type: mapping.type,
    variable_ref: mapping.variable_ref,
  })),
  output_variables: normalizeCodeOutputVariables(params).map((output) => ({
    name: output.name,
    type: output.type,
  })),
  timeout: readPositiveNumberParam(params.timeout, defaultScriptTimeout),
});

// ====================== 运动参数辅助函数 ======================

/**
 * 为单个身体部位添加运动控制参数（分部位格式专用）。
 * 如果该部位的 enabled 为 false，则跳过不生成。
 */
const addMotionBodyPartParams = (
  target: YamlObject,
  params: Record<string, unknown>,
  bodyPart: "left_arm" | "right_arm" | "waist",
  fallbackControlType: string,
): void => {
  const enabled = readBooleanParam(params[`${bodyPart}_enabled`], true);
  if (!enabled) {
    return;
  }

  // 腰部没有末端 frame pose 控制入口，协议层固定为 ABS_JOINT，避免旧配置把
  // ABS_POSE/DELTA_POSE 下发到 executor 后触发机器人控制边界混乱。
  const controlType =
    bodyPart === "waist"
      ? "ABS_JOINT"
      : normalizeMotionControlType(params[`${bodyPart}_control_type`], fallbackControlType);

  target[bodyPart] = {
    control_type: controlType,
    action_data: parseMotionActionData(params[`${bodyPart}_action_data`], motionPoseFallbacks[bodyPart]),
  };
};

/** 归一化身体部位名称，非 right_arm/waist 一律视为 left_arm */
const normalizeMotionBodyPart = (value: string): "left_arm" | "right_arm" | "waist" => {
  if (value === "right_arm" || value === "waist") {
    return value;
  }

  return "left_arm";
};

/** 归一化运动控制类型，通过别名映射表兼容多种写法 */
const normalizeMotionControlType = (value: unknown, fallback: string): string => {
  if (typeof value !== "string") {
    return fallback;
  }

  return motionControlTypeAliases[value] ?? fallback;
};

/** 归一化末端目标，通过别名映射表兼容多种写法 */
const normalizeEndEffectorTarget = (
  value: unknown,
): "left_tool" | "right_tool" | "dual_tool" => {
  if (typeof value !== "string") {
    return "left_tool";
  }

  return endEffectorTargetAliases[value.trim()] ?? "left_tool";
};

const readSingleEndEffectorSideParam = (
  targetEnd: "left_tool" | "right_tool" | "dual_tool",
  leftValue: unknown,
  rightValue: unknown,
): unknown => {
  if (targetEnd === "left_tool") {
    return leftValue;
  }
  if (targetEnd === "right_tool") {
    return rightValue;
  }
  return undefined;
};

/** 归一化力控机械臂，未知值保守回退到左臂默认值。 */
const normalizeForceControlArm = (value: unknown): "left_arm" | "right_arm" =>
  value === "right_arm" ? "right_arm" : "left_arm";

/** 归一化力控移动方式，未知值回退到当前默认的移动直到受力。 */
const normalizeForceControlMethod = (value: unknown): "smooth_move" | "move_until_force" =>
  value === "smooth_move" ? "smooth_move" : "move_until_force";

/** 读取力控相对方向向量。校验层负责阻断零向量，这里只做 YAML 生成 fallback。 */
const readForceControlDeltaXyz = (value: unknown): number[] => {
  const numbers = parseNumberArray(value, defaultForceControlDeltaXyz);
  return numbers.length === 3 ? numbers : defaultForceControlDeltaXyz;
};

// ====================== 数值解析函数 ======================

/**
 * 将输入解析为数值数组。
 *
 * 支持三种输入格式：
 * 1. 数组：如 [0, 1, 2]
 * 2. JSON 字符串：如 "[0, 1, 2]"
 * 3. 逗号/空格分隔字符串：如 "0, 1, 2" 或 "0 1 2"
 *
 * 如果解析失败或值无效，返回 fallback。
 */
const parseNumberArray = (value: unknown, fallback: number[]): number[] => {
  // 直接是数组
  if (Array.isArray(value)) {
    const numbers = value.map((item) => Number(item));
    return numbers.every(Number.isFinite) ? numbers : fallback;
  }

  // 非字符串返回 fallback
  if (typeof value !== "string") {
    return fallback;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return fallback;
  }

  // 先尝试 JSON 解析（兼容数组格式的 JSON 字符串）
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (Array.isArray(parsed)) {
      const numbers = parsed.map((item) => Number(item));
      return numbers.every(Number.isFinite) ? numbers : fallback;
    }
  } catch {
    // 允许用户在配置里输入逗号或空格分隔的数组，JSON 解析失败后继续走宽松解析。
  }

  // 宽松解析：按逗号或空白字符分割
  const numbers = trimmed.split(/[,\s]+/).map((item) => Number(item));
  return numbers.length > 0 && numbers.every(Number.isFinite) ? numbers : fallback;
};

/**
 * 解析运动 action_data——可以是数值数组或变量引用字符串。
 *
 * 如果是 `$.variables.*` 格式的字符串，直接保留原值（运行时由 executor 解析）；
 * 否则尝试解析为数值数组。
 */
const parseMotionActionData = (value: unknown, fallback: number[]): number[] | string => {
  if (typeof value === "string") {
    const trimmed = value.trim();
    // 保留变量引用原样
    if (trimmed.startsWith("$.variables.")) {
      return trimmed;
    }
  }

  return parseNumberArray(value, fallback);
};

// ====================== 参数读取工具函数 ======================

/** 读取正数参数，无效时返回 fallback */
const readPositiveNumberParam = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;

/** 读取正整数参数，无效时返回 fallback */
const readPositiveIntegerParam = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isInteger(value) && value > 0 ? value : fallback;

/** 读取非负数参数，无效时返回 fallback */
const readNonNegativeNumberParam = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;

/** 读取整数范围参数，无效时返回 fallback */
const readIntegerRangeParam = (
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max
    ? value
    : fallback;

/** 读取数值范围参数，无效时返回 fallback */
const readNumberRangeParam = (
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number =>
  typeof value === "number" && Number.isFinite(value) && value >= min && value <= max
    ? value
    : fallback;

/** 读取字符串参数（trim 后），无效时返回 fallback */
const readStringParam = (value: unknown, fallback: string): string =>
  typeof value === "string" ? value.trim() : fallback;

/** 读取末端开合度参数（限定在 0~1 范围内） */
const readEndEffectorOpeningParam = (value: unknown, fallback: number): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }

  return clampNumber(value, 0, 1);
};

/**
 * 读取运动速度参数。客户端 UI 用 0.1~1 表达速度档位；
 * 真机执行边界仍保持 executor/GDK 已验证的 0.001~0.1 velocity 区间。
 */
const readMotionSpeedParam = (value: unknown, fallback: number): number => {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return fallback;
  }

  if (value < motionUiSpeedMin) {
    return roundMotionSpeed(clampNumber(value, motionSpeedMin, motionSpeedMax));
  }

  if (value <= motionUiSpeedMax) {
    return roundMotionSpeed(clampNumber(value * motionSpeedMax, motionSpeedMin, motionSpeedMax));
  }

  return motionSpeedMax;
};

/** 将数值限制在 [min, max] 范围内 */
const clampNumber = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const roundMotionSpeed = (value: number): number => Number(value.toFixed(6));

/**
 * 读取布尔参数——支持 boolean 值和 "true"/"false" 字符串。
 */
const readBooleanParam = (value: unknown, fallback: boolean): boolean => {
  if (typeof value === "boolean") {
    return value;
  }

  if (typeof value === "string") {
    if (value === "true") {
      return true;
    }
    if (value === "false") {
      return false;
    }
  }

  return fallback;
};

// ====================== 通用 YAML 值转换 ======================

/**
 * 将任意 JavaScript 值转换为 YAML 值。
 *
 * 转换规则：
 * - null → null
 * - string / boolean → 原值
 * - number → 有限数字保留原值，Infinity/NaN 转字符串
 * - Array → 递归转换每个元素
 * - 纯对象 → 递归转换每个 value
 * - 其他（函数、Symbol 等） → String(value)
 */
const toYamlValue = (value: unknown): YamlValue => {
  if (value === null) {
    return null;
  }

  if (typeof value === "string" || typeof value === "boolean") {
    return value;
  }

  if (typeof value === "number") {
    return Number.isFinite(value) ? value : String(value);
  }

  if (Array.isArray(value)) {
    return value.map(toYamlValue);
  }

  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, toYamlValue(item)]),
    );
  }

  return String(value);
};

// ====================== YAML 序列化引擎 ======================

/**
 * 自研 YAML 序列化器——将 YamlValue 树转为 YAML 格式字符串。
 *
 * 不使用第三方 YAML 库的原因：
 * 1. Electron 打包兼容性——部分 YAML 库的 native 模块在 Electron 中不可用
 * 2. 格式化控制——可以精确控制缩进、数组项格式、key 加引号规则
 * 3. 零依赖——减小包体积和供应链风险
 *
 * @param value  - 要序列化的 YAML 值树
 * @param indent - 当前缩进空格数（递归时递增）
 */
const stringifyYaml = (value: YamlValue, indent = 0): string => {
  const pad = " ".repeat(indent);

  // 标量：直接格式化输出
  if (isYamlScalar(value)) {
    return `${pad}${formatYamlScalar(value)}`;
  }

  // 数组
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return `${pad}[]`;
    }

    return value.map((item) => stringifyYamlArrayItem(item, indent)).join("\n");
  }

  // 对象
  const entries = Object.entries(value);
  if (entries.length === 0) {
    return `${pad}{}`;
  }

  return entries.map(([key, item]) => stringifyYamlObjectEntry(key, item, indent)).join("\n");
};

/**
 * 序列化 YAML 数组项。
 *
 * 首项采用 YAML `- key: value` 内联格式（与父级 key 在同一行），
 * 其余项缩进对齐到首项的 value 位置。
 *
 * 例如：
 * ```yaml
 * nodes:
 *   - id: "node1"
 *     type: "worker"
 *   - id: "node2"
 *     type: "assign"
 * ```
 */
const stringifyYamlArrayItem = (item: YamlValue, indent: number): string => {
  const pad = " ".repeat(indent);

  // 标量数组项
  if (isYamlScalar(item)) {
    return `${pad}- ${formatYamlScalar(item)}`;
  }

  // 嵌套数组
  if (Array.isArray(item)) {
    return `${pad}-\n${stringifyYaml(item, indent + 2)}`;
  }

  // 对象数组项
  const entries = Object.entries(item);
  if (entries.length === 0) {
    return `${pad}- {}`;
  }

  // 首项内联：`- key: value`
  const [[firstKey, firstValue], ...restEntries] = entries;
  const firstEntry = stringifyYamlObjectEntry(firstKey, firstValue, indent + 2).trimStart();
  const rest = restEntries.map(([key, value]) => stringifyYamlObjectEntry(key, value, indent + 2));

  return [`${pad}- ${firstEntry}`, ...rest].join("\n");
};

/**
 * 序列化 YAML 对象的键值对。
 *
 * - 如果值是标量：`key: value` 同行输出
 * - 如果值是空数组/空对象：`key: []` / `key: {}` 同行输出
 * - 如果值是非空数组/对象：`key:\n` 换行 + 缩进递归
 */
const stringifyYamlObjectEntry = (key: string, item: YamlValue, indent: number): string => {
  const pad = " ".repeat(indent);
  const yamlKey = formatYamlKey(key);

  if (isYamlScalar(item)) {
    return `${pad}${yamlKey}: ${formatYamlScalar(item)}`;
  }

  if (Array.isArray(item) && item.length === 0) {
    return `${pad}${yamlKey}: []`;
  }

  if (!Array.isArray(item) && Object.keys(item).length === 0) {
    return `${pad}${yamlKey}: {}`;
  }

  return `${pad}${yamlKey}:\n${stringifyYaml(item, indent + 2)}`;
};

// ====================== YAML 格式化工具 ======================

/** 判断值是否为纯对象（非 null、非数组） */
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** 判断值是否为 YAML 标量类型 */
const isYamlScalar = (value: YamlValue): value is YamlScalar =>
  value === null ||
  typeof value === "string" ||
  typeof value === "number" ||
  typeof value === "boolean";

/**
 * 格式化 YAML 标量值。
 *
 * 字符串处理规则：
 * - 纯字母/数字/常用字符 → 不加引号输出
 * - 包含特殊字符（冒号、括号、换行等） → JSON.stringify 加引号并转义
 * - 数字/布尔 → String() 直出
 * - null → "null"
 */
const formatYamlScalar = (value: YamlScalar): string => {
  if (value === null) {
    return "null";
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }

  if (canUsePlainYamlString(value)) {
    return value;
  }

  return JSON.stringify(value);
};

/**
 * YAML key 格式化：合法的 key（字母/数字/下划线/横线）不加引号；
 * 包含特殊字符时用 JSON.stringify 加引号。
 */
const formatYamlKey = (key: string): string =>
  /^[A-Za-z_][A-Za-z0-9_-]*$/.test(key) ? key : JSON.stringify(key);

/**
 * 判断一个字符串能否直接作为 YAML 纯量输出（不加引号）。
 *
 * 需要加引号的情况：
 * - 空字符串
 * - 首尾有空格（YAML 会忽略首尾空格）
 * - 包含控制字符（\r \n \t）
 * - 是 YAML 保留字：null、true、false、~
 * - 看起来像数字（避免被 YAML 解析器误认为数字）
 * - 以 `-`、`?`、`:` 开头（YAML 特殊语义）
 * - 包含 YAML 特殊字符：: # { } [ ] , & * ? | < > = ! % @ `
 */
const canUsePlainYamlString = (value: string): boolean =>
  value.length > 0 &&
  !/^\s|\s$/.test(value) &&
  !/[\r\n\t]/.test(value) &&
  !/^(?:null|true|false|~)$/i.test(value) &&
  !/^[+-]?(?:\d+|\d+\.\d+|\.\d+)(?:e[+-]?\d+)?$/i.test(value) &&
  !/^[-?:]/.test(value) &&
  !/[:#{}\[\],&*?|<>=!%@`]/.test(value);
