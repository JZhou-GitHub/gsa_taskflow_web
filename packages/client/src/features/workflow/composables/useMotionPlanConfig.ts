import type { RobotArmMotionBodyPart, RobotCurrentPoseSnapshot, WorkflowNode } from "@geniestudio/shared";
import { ElMessage } from "element-plus";
import { ref, type Ref } from "vue";
import { parseNumericArray } from "@/features/workflow/utils/motionParams";
import { useI18n } from "@/i18n";
import { ensureApi, getErrorMessage, getResultErrorMessage, ipcTimeout } from "@/utils/ipc";

export type MotionBodyPart = "left_arm" | "right_arm" | "waist";

export type MotionBodyPartConfig = {
  key: MotionBodyPart;
  label: string;
};

export type MotionControlType = "ABS_POSE" | "DELTA_POSE" | "ABS_JOINT";

export type MotionComponent = {
  label: string;
  index: number;
  tone: "x" | "y" | "z" | "joint";
};

export const motionSpeedLimits = {
  min: 0.1,
  max: 1,
  step: 0.1,
  defaultValue: 0.5,
} as const;

const legacyGdkMotionSpeedMax = 0.1;

export const motionBodyPartConfigs: MotionBodyPartConfig[] = [
  { key: "left_arm", label: "左臂" },
  { key: "right_arm", label: "右臂" },
  { key: "waist", label: "腰部" },
];

export const motionControlTypeOptions: { label: string; value: MotionControlType }[] = [
  { label: "绝对位姿", value: "ABS_POSE" },
  { label: "相对位姿", value: "DELTA_POSE" },
  { label: "绝对关节角", value: "ABS_JOINT" },
];

const motionDefaultControlTypes: Record<MotionBodyPart, MotionControlType> = {
  left_arm: "ABS_POSE",
  right_arm: "ABS_JOINT",
  waist: "ABS_JOINT",
};

const motionDefaultNumberParams: Record<"speed" | "timeout", number> = {
  speed: motionSpeedLimits.defaultValue,
  timeout: 50,
};

const motionPoseLabels: Record<Exclude<MotionControlType, "ABS_JOINT">, string[]> = {
  ABS_POSE: ["x", "y", "z", "qx", "qy", "qz", "qw"],
  DELTA_POSE: ["dx", "dy", "dz", "dqx", "dqy", "dqz", "dqw"],
};

// 运动规划节点（action.motion_plan_skill）的参数读写。
// 直接读写传入 workflowNode 的 params，与一期画布突变写法保持一致。
export const useMotionPlanConfig = (workflowNode: Ref<WorkflowNode | null>) => {
  const currentPoseLoadingPart = ref<MotionBodyPart | null>(null);
  const { t } = useI18n();

  const getMotionParamKey = (part: MotionBodyPart, suffix: string): string => `${part}_${suffix}`;

  const getMotionPartLength = (part: MotionBodyPart): number => (part === "waist" ? 5 : 7);

  const getMotionActionDataLength = (part: MotionBodyPart): number =>
    getMotionControlType(part) === "ABS_JOINT" ? getMotionPartLength(part) : 7;

  const getMotionActionData = (part: MotionBodyPart): number[] => {
    const node = workflowNode.value;
    if (!node) {
      return Array.from({ length: getMotionActionDataLength(part) }, () => 0);
    }

    return parseNumericArray(
      node.params[getMotionParamKey(part, "action_data")],
      getMotionActionDataLength(part),
    );
  };

  const getMotionActionDataReference = (part: MotionBodyPart): string => {
    const value = workflowNode.value?.params[getMotionParamKey(part, "action_data")];
    return typeof value === "string" && value.trim().startsWith("$.variables.")
      ? value.trim()
      : "";
  };

  const setMotionActionData = (part: MotionBodyPart, values: number[]) => {
    const node = workflowNode.value;
    if (!node) {
      return;
    }

    node.params[getMotionParamKey(part, "action_data")] = JSON.stringify(values);
  };

  const setMotionActionDataReference = (part: MotionBodyPart, reference: string) => {
    const node = workflowNode.value;
    if (!node || !reference.trim().startsWith("$.variables.")) {
      return;
    }
    node.params[getMotionParamKey(part, "action_data")] = reference.trim();
  };

  const clearMotionActionDataReference = (part: MotionBodyPart) => {
    setMotionActionData(
      part,
      Array.from({ length: getMotionActionDataLength(part) }, () => 0),
    );
  };

  const getMotionEnabled = (part: MotionBodyPart): boolean => {
    const node = workflowNode.value;
    const value = node?.params[getMotionParamKey(part, "enabled")];
    return typeof value === "boolean" ? value : true;
  };

  const updateMotionEnabled = (part: MotionBodyPart, value: boolean) => {
    const node = workflowNode.value;
    if (!node) {
      return;
    }

    node.params[getMotionParamKey(part, "enabled")] = value;
  };

  const getMotionControlType = (part: MotionBodyPart): MotionControlType => {
    const node = workflowNode.value;
    const value = node?.params[getMotionParamKey(part, "control_type")];
    return value === "ABS_POSE" || value === "DELTA_POSE" || value === "ABS_JOINT"
      ? value
      : motionDefaultControlTypes[part];
  };

  const updateMotionControlType = (part: MotionBodyPart, value: string | number | boolean) => {
    const node = workflowNode.value;
    if (!node) {
      return;
    }

    if (value === "ABS_POSE" || value === "DELTA_POSE" || value === "ABS_JOINT") {
      node.params[getMotionParamKey(part, "control_type")] = value;
    }
  };

  const getMotionAxisTone = (label: string): MotionComponent["tone"] => {
    if (label.includes("x") || label === "x") {
      return "x";
    }
    if (label.includes("y") || label === "y") {
      return "y";
    }
    if (label.includes("z") || label === "z") {
      return "z";
    }
    return "joint";
  };

  const getMotionPartComponents = (part: MotionBodyPart): MotionComponent[] => {
    const controlType = getMotionControlType(part);
    const labels =
      controlType === "ABS_JOINT"
        ? Array.from({ length: getMotionPartLength(part) }, (_item, index) => `J${index + 1}`)
        : motionPoseLabels[controlType];

    return labels.map((label, index) => ({
      label,
      index,
      tone: getMotionAxisTone(label),
    }));
  };

  const getMotionDataValue = (part: MotionBodyPart, index: number): number =>
    getMotionActionData(part)[index] ?? 0;

  const updateMotionDataValue = (
    part: MotionBodyPart,
    index: number,
    value: number | undefined,
  ) => {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return;
    }

    const nextValues = getMotionActionData(part);
    nextValues[index] = value;
    setMotionActionData(part, nextValues);
  };

  const copyMotionDataValue = (
    part: MotionBodyPart,
    index: number,
    event: ClipboardEvent,
  ) => {
    event.clipboardData?.setData("text/plain", String(getMotionDataValue(part, index)));
    event.preventDefault();
  };

  const pasteMotionDataValue = (
    part: MotionBodyPart,
    index: number,
    event: ClipboardEvent,
  ) => {
    const value = parseSingleMotionNumber(event.clipboardData?.getData("text/plain") ?? "");
    if (value === null) {
      return;
    }

    event.preventDefault();
    updateMotionDataValue(part, index, value);
  };

  const getMotionNumberParam = (key: "speed" | "timeout"): number => {
    const value = workflowNode.value?.params[key];
    if (key === "speed") {
      return normalizeMotionSpeed(value);
    }

    return readPositiveNumber(value, motionDefaultNumberParams[key]);
  };

  const updateMotionNumberParam = (
    key: "speed" | "timeout",
    value: number | number[] | undefined,
  ) => {
    const node = workflowNode.value;
    if (!node) {
      return;
    }

    const numericValue = Array.isArray(value) ? value[0] : value;
    node.params[key] =
      key === "speed"
        ? normalizeMotionSpeed(numericValue)
        : readPositiveNumber(numericValue, motionDefaultNumberParams[key]);
  };

  const ensureMotionDefaults = () => {
    const node = workflowNode.value;
    if (!node) {
      return;
    }

    const speed = normalizeMotionSpeed(node.params.speed);
    if (node.params.speed !== speed) {
      node.params.speed = speed;
    }

    const timeout = readPositiveNumber(node.params.timeout, motionDefaultNumberParams.timeout);
    if (node.params.timeout !== timeout) {
      node.params.timeout = timeout;
    }
  };

  const fillCurrentMotionPose = async (part: MotionBodyPart) => {
    const controlType = getMotionControlType(part);
    if (controlType === "DELTA_POSE") {
      ElMessage.warning(t("当前仅支持绝对关节角和绝对位姿的当前值读取"));
      return;
    }
    if (controlType === "ABS_POSE" && !isMotionArmPart(part)) {
      ElMessage.warning(t("腰部仅支持绝对关节角的当前值读取"));
      return;
    }

    const api = ensureApi(window.robotApi, t("机器人当前位姿接口"));
    if (!api) {
      return;
    }

    currentPoseLoadingPart.value = part;
    try {
      const result = await ipcTimeout(t("获取当前位姿"), api.getCurrentPose(), 10_000);
      if (!result.ok) {
        throw new Error(getResultErrorMessage(result));
      }

      const group = result.data.groups[part];
      if (!group) {
        throw new Error(t("当前响应缺少{bodyPart}关节快照", { bodyPart: t(String(part)) }));
      }
      const expectedLength = getMotionPartLength(part);
      if (controlType === "ABS_JOINT" && group.positions.length !== expectedLength) {
        throw new Error(
          t("{bodyPart} 当前关节数量应为 {count}", {
            bodyPart: t(String(group.bodyPart)),
            count: expectedLength,
          }),
        );
      }

      const failedJoints = group.joints.filter((joint) => !isZeroError(joint.errorCode));
      if (failedJoints.length > 0) {
        throw new Error(t("关节错误码非 0：{joints}", { joints: failedJoints.map((joint) => joint.name).join(", ") }));
      }
      if (!isZeroError(result.data.motionStatus.errorCode)) {
        throw new Error(
          t("运动控制状态异常：{code} {message}", {
            code: result.data.motionStatus.errorCode,
            message: result.data.motionStatus.errorMsg,
          }),
        );
      }

      updateMotionEnabled(part, true);
      if (controlType === "ABS_JOINT") {
        setMotionActionData(part, group.positions);
        ElMessage.success(t("已填入当前绝对关节角"));
        return;
      }

      if (!isMotionArmPart(part)) {
        throw new Error(t("腰部仅支持绝对关节角的当前值读取"));
      }
      const poseValues = readCurrentFramePoseValues(result.data, part);
      if (!poseValues) {
        throw new Error(t("当前响应缺少{bodyPart}末端绝对位姿", { bodyPart: t(String(part)) }));
      }
      setMotionActionData(part, poseValues);
      ElMessage.success(t("已填入当前绝对位姿"));
    } catch (error) {
      ElMessage.error(getErrorMessage(error, t("获取当前位姿失败")));
    } finally {
      currentPoseLoadingPart.value = null;
    }
  };

  const getMotionCurrentPoseLoading = (part: MotionBodyPart): boolean => {
    return currentPoseLoadingPart.value === part;
  };

  const showMotionBindingPlaceholder = () => {
    ElMessage.info(t("变量绑定将在后续节点参数联动中接入"));
  };

  return {
    getMotionEnabled,
    updateMotionEnabled,
    getMotionControlType,
    updateMotionControlType,
    getMotionPartComponents,
    getMotionDataValue,
    getMotionActionDataReference,
    setMotionActionDataReference,
    clearMotionActionDataReference,
    updateMotionDataValue,
    copyMotionDataValue,
    pasteMotionDataValue,
    getMotionNumberParam,
    updateMotionNumberParam,
    ensureMotionDefaults,
    fillCurrentMotionPose,
    getMotionCurrentPoseLoading,
    showMotionBindingPlaceholder,
  };
};

const motionNumberTextPattern = /^[+-]?(?:(?:\d+\.?\d*)|(?:\.\d+))(?:e[+-]?\d+)?$/i;

const parseSingleMotionNumber = (value: string): number | null => {
  const trimmed = value.trim();
  if (!motionNumberTextPattern.test(trimmed)) {
    return null;
  }

  const numericValue = Number(trimmed);
  return Number.isFinite(numericValue) ? numericValue : null;
};

const isMotionArmPart = (part: MotionBodyPart): part is RobotArmMotionBodyPart =>
  part === "left_arm" || part === "right_arm";

const readCurrentFramePoseValues = (
  snapshot: RobotCurrentPoseSnapshot,
  part: RobotArmMotionBodyPart,
): number[] | null => {
  const pose = snapshot.framePoses?.[part];
  if (!pose) {
    return null;
  }

  // ABS_POSE 的“当前位姿”来自 GDK motion_control_status.frame_poses，
  // 与 ABS_JOINT 的 get_joint_states 关节数组分开回填，避免坐标/单位混用。
  const values =
    readFiniteArray(pose.values, 7) ??
    readFiniteArray([...pose.position, ...pose.orientation], 7);
  return values;
};

const readFiniteArray = (values: unknown, expectedLength: number): number[] | null => {
  if (!Array.isArray(values) || values.length !== expectedLength) {
    return null;
  }

  const numbers = values.map((value) => Number(value));
  return numbers.every(Number.isFinite) ? numbers : null;
};

const normalizeMotionSpeed = (value: unknown): number => {
  const number = readPositiveNumber(value, motionSpeedLimits.defaultValue);
  if (number < motionSpeedLimits.min) {
    // 兼容旧版直接保存 GDK velocity（0.001~0.1）的节点参数；
    // 画布表单统一迁移为 0.1~1 的 UI 滑条值，YAML 生成时再映射回执行器速度。
    return roundMotionSpeed(
      clampNumber(number / legacyGdkMotionSpeedMax, motionSpeedLimits.min, motionSpeedLimits.max),
    );
  }
  return roundMotionSpeed(clampNumber(number, motionSpeedLimits.min, motionSpeedLimits.max));
};

const readPositiveNumber = (value: unknown, fallback: number): number => {
  const number = readFiniteNumber(value);
  return number > 0 ? number : fallback;
};

const readFiniteNumber = (value: unknown): number => {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : Number.NaN;
  }
  if (typeof value === "string" && value.trim()) {
    const number = Number(value);
    return Number.isFinite(number) ? number : Number.NaN;
  }
  return Number.NaN;
};

const clampNumber = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const roundMotionSpeed = (value: number): number => Number(value.toFixed(3));

const isZeroError = (errorCode: unknown): boolean => {
  if (errorCode === null || errorCode === undefined) {
    return true;
  }
  if (typeof errorCode === "boolean") {
    return !errorCode;
  }
  if (typeof errorCode === "number") {
    return errorCode === 0;
  }
  if (typeof errorCode === "string") {
    return errorCode.trim() === "" || errorCode.trim() === "0";
  }
  return false;
};
