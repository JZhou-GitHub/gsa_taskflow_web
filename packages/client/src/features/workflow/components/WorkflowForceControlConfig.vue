<script setup lang="ts">
import "@/features/workflow/styles/components/force-control.css";
import { ArrowDown, ArrowRight } from "@element-plus/icons-vue";
import { ref } from "vue";
import type { WorkflowNode } from "@geniestudio/shared";
import { useI18n } from "@/i18n";

type ForceControlArm = "left_arm" | "right_arm";
type ForceControlMethod = "smooth_move" | "move_until_force";

const props = defineProps<{ workflowNode: WorkflowNode | null }>();
const { t } = useI18n();

const armOptions: Array<{ label: string; value: ForceControlArm }> = [
  { label: "左臂", value: "left_arm" },
  { label: "右臂", value: "right_arm" },
];

const methodOptions: Array<{ label: string; value: ForceControlMethod }> = [
  { label: "平滑移动", value: "smooth_move" },
  { label: "移动直到受力", value: "move_until_force" },
];

const directionComponents = [
  { label: "x", index: 0, tone: "x" },
  { label: "y", index: 1, tone: "y" },
  { label: "z", index: 2, tone: "z" },
] as const;

const defaultDeltaXyz = [0, 0, 1] as const;
const forceAdvancedOpen = ref(true);

const getDefaultDeltaValue = (index: number): number => defaultDeltaXyz[index] ?? 0;

const getArm = (): ForceControlArm =>
  props.workflowNode?.params.arm === "right_arm" ? "right_arm" : "left_arm";

const updateArm = (value: string | number | boolean | undefined): void => {
  if (!props.workflowNode) {
    return;
  }
  props.workflowNode.params.arm = value === "right_arm" ? "right_arm" : "left_arm";
};

const getMethod = (): ForceControlMethod =>
  props.workflowNode?.params.method === "smooth_move" ? "smooth_move" : "move_until_force";

const updateMethod = (value: ForceControlMethod): void => {
  if (!props.workflowNode) {
    return;
  }
  props.workflowNode.params.method = value;
};

const readDeltaXyz = (): number[] => {
  const value = props.workflowNode?.params.delta_xyz;
  if (Array.isArray(value) && value.length === 3) {
    const numbers = value.map((item) => Number(item));
    if (numbers.every(Number.isFinite)) {
      return numbers;
    }
  }
  return [...defaultDeltaXyz];
};

const getDeltaValue = (index: number): number => readDeltaXyz()[index] ?? getDefaultDeltaValue(index);

const updateDeltaValue = (index: number, value: number | undefined): void => {
  if (!props.workflowNode) {
    return;
  }
  const nextValues = readDeltaXyz();
  nextValues[index] = Number.isFinite(value) ? Number(value) : getDefaultDeltaValue(index);
  props.workflowNode.params.delta_xyz = nextValues;
};

const getNumberParam = (key: string, fallback: number): number => {
  const rawValue = props.workflowNode?.params[key];
  const value = typeof rawValue === "number" ? rawValue : Number(rawValue);
  return Number.isFinite(value) ? value : fallback;
};

const updateNumberParam = (
  key: string,
  value: number | undefined,
  fallback: number,
): void => {
  if (!props.workflowNode) {
    return;
  }
  props.workflowNode.params[key] = Number.isFinite(value) ? Number(value) : fallback;
};
</script>

<template>
  <div class="workflow-force-config">
    <section class="workflow-force-note">
      <span>{{ t("注意：力控模式下不支持腰部") }}</span>
    </section>

    <section class="workflow-force-section">
      <el-radio-group
        class="workflow-force-arm-switch"
        :model-value="getArm()"
        @update:model-value="updateArm"
      >
        <el-radio
          v-for="option in armOptions"
          :key="option.value"
          :value="option.value"
        >
          {{ t(option.label) }}
        </el-radio>
      </el-radio-group>
    </section>

    <section class="workflow-force-section workflow-force-section--divider">
      <div class="workflow-force-label">{{ t("末端相对移动方向") }}</div>
      <div class="workflow-force-direction-grid">
        <label
          v-for="component in directionComponents"
          :key="component.label"
          class="workflow-force-direction-field"
        >
          <span :class="['workflow-force-axis', `workflow-force-axis--${component.tone}`]">
            {{ component.label }}
          </span>
          <el-input-number
            :model-value="getDeltaValue(component.index)"
            controls-position="right"
            inputmode="decimal"
            @update:model-value="updateDeltaValue(component.index, $event ?? undefined)"
          />
        </label>
      </div>
    </section>

    <section class="workflow-force-section workflow-force-section--divider">
      <div class="workflow-force-field-label">
        <span>{{ t("移动方式") }}</span>
        <b class="workflow-force-required">*</b>
      </div>
      <div class="workflow-force-methods">
        <button
          v-for="option in methodOptions"
          :key="option.value"
          type="button"
          :class="[
            'workflow-force-method-button',
            { 'workflow-force-method-button--active': getMethod() === option.value },
          ]"
          @click="updateMethod(option.value)"
        >
          {{ t(option.label) }}
        </button>
      </div>

      <label v-if="getMethod() === 'move_until_force'" class="workflow-force-field">
        <span>{{ t("外力阈值(N)") }}</span>
        <el-input-number
          :model-value="getNumberParam('force_threshold', 10)"
          :controls="false"
          :min="0.001"
          :step="0.1"
          inputmode="decimal"
          @update:model-value="updateNumberParam('force_threshold', $event ?? undefined, 10)"
        />
      </label>
    </section>

    <section class="workflow-force-advanced">
      <button
        class="workflow-force-advanced-header"
        type="button"
        @click="forceAdvancedOpen = !forceAdvancedOpen"
      >
        <span>{{ t("高级配置") }}</span>
        <el-icon>
          <component :is="forceAdvancedOpen ? ArrowDown : ArrowRight" />
        </el-icon>
      </button>

      <div v-show="forceAdvancedOpen" class="workflow-force-advanced-body">
        <label class="workflow-force-field">
          <span>{{ t("超时时长(s)") }}</span>
          <el-input-number
            :model-value="getNumberParam('timeout_s', 50)"
            :controls="false"
            :min="0.001"
            :step="1"
            inputmode="decimal"
            @update:model-value="updateNumberParam('timeout_s', $event ?? undefined, 50)"
          />
        </label>
        <label class="workflow-force-field">
          <span>
            {{ t("控制频率(Hz)") }}
            <b class="workflow-force-required">*</b>
          </span>
          <el-input-number
            :model-value="getNumberParam('control_hz', 50)"
            :controls="false"
            :min="1"
            :max="100"
            :step="1"
            inputmode="numeric"
            @update:model-value="updateNumberParam('control_hz', $event ?? undefined, 50)"
          />
        </label>
        <label class="workflow-force-field">
          <span>
            {{ t("步长(m)") }}
            <b class="workflow-force-required">*</b>
          </span>
          <el-input-number
            :model-value="getNumberParam('step', 0.01)"
            :controls="false"
            :min="0.001"
            :max="0.05"
            :step="0.001"
            inputmode="decimal"
            @update:model-value="updateNumberParam('step', $event ?? undefined, 0.01)"
          />
        </label>
      </div>
    </section>
  </div>
</template>
