import {
  Aim,
  Clock,
  Connection,
  Coordinate,
  Cpu,
  MagicStick,
  Operation,
  Position,
  SemiSelect,
  SetUp,
  Share,
  VideoPlay,
} from "@element-plus/icons-vue";
import type { Component } from "vue";

export type WorkflowNodeIconTone =
  | "start"
  | "end"
  | "logic"
  | "control"
  | "script"
  | "perception";

export type WorkflowNodeIconMeta = {
  icon: Component;
  tone: WorkflowNodeIconTone;
};

const workflowNodeIconMetaByType: Record<string, WorkflowNodeIconMeta> = {
  "special.start": { icon: VideoPlay, tone: "start" },
  "special.end": { icon: SemiSelect, tone: "end" },
  "logic.timer": { icon: Clock, tone: "logic" },
  "logic.loop": { icon: Operation, tone: "logic" },
  "logic.parallel": { icon: Share, tone: "logic" },
  "logic.condition": { icon: Aim, tone: "logic" },
  "action.qr_pose_skill": { icon: Coordinate, tone: "perception" },
  "action.motion_plan_skill": { icon: Connection, tone: "control" },
  "action.force_control_skill": { icon: Aim, tone: "control" },
  "action.control_end_effector_skill": { icon: SetUp, tone: "control" },
  "action.script_skill": { icon: Cpu, tone: "script" },
  "action.high_precision_navigation_skill": { icon: Position, tone: "control" },
  "action.rl_inference_skill": { icon: MagicStick, tone: "script" },
};

export const getWorkflowNodeIconMeta = (nodeType: string): WorkflowNodeIconMeta =>
  workflowNodeIconMetaByType[nodeType] ?? { icon: Operation, tone: "control" };
