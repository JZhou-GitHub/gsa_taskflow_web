<script setup lang="ts">
import "@/features/workflow/styles/components/end-effector.css";
import { InfoFilled } from "@element-plus/icons-vue";
import { computed } from "vue";
import type { WorkflowNode } from "@geniestudio/shared";
import { useI18n } from "@/i18n";

type EndEffectorTarget = "left_tool" | "right_tool";
type EndEffectorGroup = EndEffectorTarget | "dual_tool";

const props = defineProps<{ workflowNode: WorkflowNode | null }>();
const { t } = useI18n();

const targetOptions: Array<{ label: string; value: EndEffectorTarget }> = [
  { label: "左末端", value: "left_tool" },
  { label: "右末端", value: "right_tool" },
];

const defaultOpening = 0.5;
const defaultPostWaitSeconds = 1;

const getTargetEnd = (): EndEffectorGroup => {
  const value = props.workflowNode?.params.target_end;
  if (value === "right_tool" || value === "dual_tool") {
    return value;
  }
  return "left_tool";
};

const selectedTargets = computed<EndEffectorTarget[]>(() => {
  const targetEnd = getTargetEnd();
  if (targetEnd === "dual_tool") {
    return ["left_tool", "right_tool"];
  }
  return [targetEnd];
});

const isTargetSelected = (target: EndEffectorTarget): boolean =>
  selectedTargets.value.includes(target);

const updateTargetEnd = (value: unknown): void => {
  if (!props.workflowNode) {
    return;
  }
  const targets = Array.isArray(value) ? value : [];
  const uniqueTargets = targetOptions
    .map((option) => option.value)
    .filter((target) => targets.includes(target));
  if (uniqueTargets.length === 0) {
    return;
  }
  props.workflowNode.params.target_end =
    uniqueTargets.length === 2 ? "dual_tool" : uniqueTargets[0];
};

const toggleTargetEnd = (target: EndEffectorTarget): void => {
  const targets = new Set(selectedTargets.value);
  if (targets.has(target)) {
    targets.delete(target);
  } else {
    targets.add(target);
  }
  updateTargetEnd([...targets]);
};

const getSideTypeKey = (target: EndEffectorTarget): "left_end_effector_type" | "right_end_effector_type" =>
  target === "left_tool" ? "left_end_effector_type" : "right_end_effector_type";

const getSideOpeningKey = (target: EndEffectorTarget): "left_opening" | "right_opening" =>
  target === "left_tool" ? "left_opening" : "right_opening";

const getTargetLabel = (target: EndEffectorTarget): string =>
  t(targetOptions.find((option) => option.value === target)?.label ?? "左末端");

const getEndEffectorType = (target: EndEffectorTarget): string => {
  const sideValue = props.workflowNode?.params[getSideTypeKey(target)];
  if (typeof sideValue === "string") {
    return sideValue;
  }
  const value = props.workflowNode?.params.end_effector_type;
  return typeof value === "string" ? value : "";
};

const updateEndEffectorType = (target: EndEffectorTarget, value: string | number): void => {
  if (!props.workflowNode) {
    return;
  }
  const normalized = String(value).trim();
  props.workflowNode.params[getSideTypeKey(target)] = normalized;
  if (getTargetEnd() !== "dual_tool") {
    props.workflowNode.params.end_effector_type = normalized;
  }
};

const getOpening = (target: EndEffectorTarget): number => {
  const sideValue = props.workflowNode?.params[getSideOpeningKey(target)];
  const rawValue = sideValue ?? props.workflowNode?.params.opening;
  const value = typeof rawValue === "number" ? rawValue : Number(rawValue);
  return Number.isFinite(value) ? clampOpening(value) : defaultOpening;
};

const updateOpening = (target: EndEffectorTarget, value: number | undefined): void => {
  if (!props.workflowNode) {
    return;
  }
  const opening = Number.isFinite(value) ? clampOpening(Number(value)) : defaultOpening;
  props.workflowNode.params[getSideOpeningKey(target)] = opening;
  if (getTargetEnd() !== "dual_tool") {
    props.workflowNode.params.opening = opening;
  }
};

const clampOpening = (value: number): number => Math.min(1, Math.max(0, value));

const getPostWaitSeconds = (): number => {
  const rawValue = props.workflowNode?.params.post_wait_seconds;
  const value = typeof rawValue === "number" ? rawValue : Number(rawValue);
  return Number.isFinite(value) && value >= 0 ? value : defaultPostWaitSeconds;
};

const updatePostWaitSeconds = (value: number | undefined): void => {
  if (!props.workflowNode) {
    return;
  }
  props.workflowNode.params.post_wait_seconds =
    Number.isFinite(value) && Number(value) >= 0 ? Number(value) : defaultPostWaitSeconds;
};
</script>

<template>
  <div class="workflow-end-effector-config">
    <section class="workflow-end-effector-target">
      <div class="workflow-end-effector-label">
        <span>{{ t("目标末端") }}</span>
        <span class="workflow-end-effector-required">*</span>
      </div>
      <el-checkbox-group
        class="workflow-end-effector-switch"
        :model-value="selectedTargets"
        @update:model-value="updateTargetEnd"
      >
        <el-checkbox-button
          v-for="option in targetOptions"
          :key="option.value"
          :value="option.value"
          :aria-pressed="isTargetSelected(option.value)"
          @keydown.enter.prevent="toggleTargetEnd(option.value)"
        >
          {{ t(option.label) }}
        </el-checkbox-button>
      </el-checkbox-group>
    </section>

    <section
      v-for="target in selectedTargets"
      :key="target"
      class="workflow-end-effector-body"
    >
      <h3 class="workflow-end-effector-section-title">{{ getTargetLabel(target) }}</h3>

      <label class="workflow-end-effector-field">
        <span>
          {{ t("末端型号") }}
          <b v-if="getTargetEnd() === 'dual_tool'" class="workflow-end-effector-required">*</b>
        </span>
        <el-input
          :model-value="getEndEffectorType(target)"
          :placeholder="t('由机器人上报')"
          clearable
          @update:model-value="(value: string | number) => updateEndEffectorType(target, value)"
        />
      </label>

      <label class="workflow-end-effector-field">
        <span class="workflow-end-effector-field-label">
          {{ t("开合度(0~1)") }}
          <b class="workflow-end-effector-required">*</b>
          <el-tooltip :content="t('0 表示闭合，1 表示打开；运行时会按末端型号映射到 GDK 关节位置。')">
            <el-icon class="workflow-end-effector-info"><InfoFilled /></el-icon>
          </el-tooltip>
        </span>
        <el-input-number
          :model-value="getOpening(target)"
          :controls="false"
          :min="0"
          :max="1"
          :step="0.01"
          inputmode="decimal"
          @update:model-value="(value: number | undefined) => updateOpening(target, value)"
        />
      </label>
    </section>

    <section class="workflow-end-effector-advanced">
      <h3 class="workflow-end-effector-section-title">{{ t("高级配置") }}</h3>

      <label class="workflow-end-effector-field">
        <span>{{ t("指令后等待秒数(s)") }}</span>
        <el-input-number
          :model-value="getPostWaitSeconds()"
          :controls="false"
          :min="0"
          :step="0.1"
          inputmode="decimal"
          @update:model-value="updatePostWaitSeconds"
        />
      </label>
    </section>
  </div>
</template>
