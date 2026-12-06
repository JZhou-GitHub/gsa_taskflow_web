/**
 * Taskflow 能力清单。
 *
 * 这张表是客户端关于“哪些节点可展示、哪些节点可下发”的唯一来源。
 * executor 仍会在自己的 registry 做最终安全校验；客户端先挡住未验证或占位节点，
 * 避免 UI 能画出来但运行期必然失败。
 */

export type TaskflowNodeCapabilityStatus = "supported" | "blocked" | "placeholder";

export interface TaskflowNodeCapability {
  nodeType: string;
  status: TaskflowNodeCapabilityStatus;
  clientPalette: boolean;
  taskflowPublishable: boolean;
  loopChild: boolean;
  singleNodeDebuggable: boolean;
  skillName?: string;
  implementation?: string;
  reason?: string;
}

const taskflowNodeCapabilityItems = [
  {
    nodeType: "special.start",
    status: "supported",
    clientPalette: false,
    taskflowPublishable: true,
    loopChild: false,
    singleNodeDebuggable: false,
  },
  {
    nodeType: "special.end",
    status: "supported",
    clientPalette: true,
    taskflowPublishable: true,
    loopChild: false,
    singleNodeDebuggable: false,
  },
  {
    nodeType: "logic.loop",
    status: "supported",
    clientPalette: true,
    taskflowPublishable: true,
    loopChild: false,
    singleNodeDebuggable: false,
  },
  {
    nodeType: "logic.timer",
    status: "supported",
    clientPalette: true,
    taskflowPublishable: true,
    loopChild: true,
    singleNodeDebuggable: false,
  },
  {
    nodeType: "action.motion_plan_skill",
    status: "supported",
    clientPalette: true,
    taskflowPublishable: true,
    loopChild: true,
    singleNodeDebuggable: true,
    skillName: "motion_plan_skill",
    implementation: "motion_plan",
  },
  {
    nodeType: "action.control_end_effector_skill",
    status: "supported",
    clientPalette: true,
    taskflowPublishable: true,
    loopChild: true,
    singleNodeDebuggable: true,
    skillName: "control_end_effector_skill",
    implementation: "end_effector",
  },
  {
    nodeType: "action.qr_pose_skill",
    status: "supported",
    clientPalette: true,
    taskflowPublishable: true,
    loopChild: false,
    singleNodeDebuggable: true,
    skillName: "qr_pose_skill",
    implementation: "qr_pose",
  },
  {
    nodeType: "action.script_skill",
    status: "supported",
    clientPalette: true,
    taskflowPublishable: true,
    loopChild: true,
    singleNodeDebuggable: false,
    skillName: "script_skill",
    implementation: "script",
  },
  {
    nodeType: "action.force_control_skill",
    status: "blocked",
    clientPalette: false,
    taskflowPublishable: false,
    loopChild: false,
    singleNodeDebuggable: false,
    skillName: "force_control_skill",
    implementation: "force_control",
    reason: "GDK 力控接口尚未完成真机验证",
  },
  {
    nodeType: "logic.parallel",
    status: "placeholder",
    clientPalette: true,
    taskflowPublishable: false,
    loopChild: false,
    singleNodeDebuggable: false,
    reason: "Taskflow v1 尚未定义并行调度语义",
  },
  {
    nodeType: "logic.condition",
    status: "placeholder",
    clientPalette: true,
    taskflowPublishable: false,
    loopChild: false,
    singleNodeDebuggable: false,
    reason: "Taskflow v1 尚未定义条件分支调度语义",
  },
  {
    nodeType: "action.high_precision_navigation_skill",
    status: "placeholder",
    clientPalette: true,
    taskflowPublishable: false,
    loopChild: false,
    singleNodeDebuggable: false,
    skillName: "high_precision_navigation_skill",
    reason: "高精度导航 runtime 尚未接入 executor",
  },
  {
    nodeType: "action.rl_inference_skill",
    status: "placeholder",
    clientPalette: true,
    taskflowPublishable: false,
    loopChild: false,
    singleNodeDebuggable: false,
    skillName: "rl_inference_skill",
    reason: "RL 推理 runtime 尚未接入 executor",
  },
] as const satisfies readonly TaskflowNodeCapability[];

export const TASKFLOW_NODE_CAPABILITIES: readonly TaskflowNodeCapability[] =
  taskflowNodeCapabilityItems;

export const TASKFLOW_NODE_CAPABILITY_BY_TYPE = new Map(
  TASKFLOW_NODE_CAPABILITIES.map((capability) => [capability.nodeType, capability]),
);

export const PUBLISHABLE_TASKFLOW_NODE_TYPES = new Set(
  TASKFLOW_NODE_CAPABILITIES
    .filter((capability) => capability.taskflowPublishable)
    .map((capability) => capability.nodeType),
);

export const PALETTE_TASKFLOW_NODE_TYPES = new Set(
  TASKFLOW_NODE_CAPABILITIES
    .filter((capability) => capability.clientPalette)
    .map((capability) => capability.nodeType),
);

export const SINGLE_NODE_DEBUG_TASKFLOW_NODE_TYPES = new Set(
  TASKFLOW_NODE_CAPABILITIES
    .filter((capability) => capability.singleNodeDebuggable)
    .map((capability) => capability.nodeType),
);

export const LOOP_CHILD_TASKFLOW_NODE_TYPES = new Set(
  TASKFLOW_NODE_CAPABILITIES
    .filter((capability) => capability.loopChild)
    .map((capability) => capability.nodeType),
);

export const getTaskflowNodeCapability = (
  nodeType: string,
): TaskflowNodeCapability | undefined => TASKFLOW_NODE_CAPABILITY_BY_TYPE.get(nodeType);

export const isTaskflowNodeTypePublishable = (nodeType: string): boolean =>
  PUBLISHABLE_TASKFLOW_NODE_TYPES.has(nodeType);

export const isTaskflowNodeTypeVisibleInPalette = (nodeType: string): boolean =>
  PALETTE_TASKFLOW_NODE_TYPES.has(nodeType);

export const isTaskflowNodeTypeSingleNodeDebuggable = (nodeType: string): boolean =>
  SINGLE_NODE_DEBUG_TASKFLOW_NODE_TYPES.has(nodeType);

export const isTaskflowNodeTypeAllowedInLoop = (nodeType: string): boolean =>
  LOOP_CHILD_TASKFLOW_NODE_TYPES.has(nodeType);
