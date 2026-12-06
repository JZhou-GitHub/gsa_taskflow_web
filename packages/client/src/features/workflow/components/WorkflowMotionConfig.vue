<script setup lang="ts">
import "@/features/workflow/styles/components/motion.css";
import { Aim, ArrowDown, ArrowRight, Connection } from "@element-plus/icons-vue";
import { computed, ref, toRef, watch } from "vue";
import type { WorkflowEdge, WorkflowNode } from "@geniestudio/shared";
import {
  type MotionBodyPart,
  motionBodyPartConfigs,
  motionControlTypeOptions,
  motionSpeedLimits,
  useMotionPlanConfig,
} from "@/features/workflow/composables/useMotionPlanConfig";
import { useI18n } from "@/i18n";

// 运动规划节点配置表单。直接读写传入的 workflowNode.params，与画布状态保持同一份响应式数据。
const props = defineProps<{
  workflowNode: WorkflowNode | null;
  workflowNodes?: WorkflowNode[];
  workflowEdges?: WorkflowEdge[];
}>();
const { t, td } = useI18n();

const {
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
} = useMotionPlanConfig(toRef(props, "workflowNode"));

const motionAdvancedOpen = ref(true);
const keepMotionNumberText = (value: string): string => value;
const activeBindingParts = ref<Partial<Record<MotionBodyPart, boolean>>>({});

const upstreamQrNodes = computed(() => {
  if (!props.workflowNode) {
    return [];
  }
  const ancestorIds = collectAncestorNodeIds(
    props.workflowNode.id,
    props.workflowEdges ?? [],
  );
  return (props.workflowNodes ?? []).filter(
    (node) => ancestorIds.has(node.id) && node.type === "action.qr_pose_skill",
  );
});

const motionBindingOptions = computed(() =>
  upstreamQrNodes.value.flatMap((node) =>
    readQrTargetPointNames(node).map((targetPointName) => ({
      label: `${td(node.displayName)} / ${targetPointName}`,
      value: buildQrPoseActionDataReference(node, targetPointName),
    })),
  ),
);
const motionBindingOptionValues = computed(
  () => new Set(motionBindingOptions.value.map((option) => option.value)),
);

const isMotionBindingActive = (part: MotionBodyPart): boolean =>
  Boolean(activeBindingParts.value[part] || getMotionActionDataReference(part));

// 腰部不支持变量绑定：不显示绑定图标，控制类型也固定为绝对关节角。
const isMotionBindingSupported = (part: MotionBodyPart): boolean => part !== "waist";

const isMotionBindingShown = (part: MotionBodyPart): boolean =>
  isMotionBindingSupported(part) && isMotionBindingActive(part);

const getMotionControlTypeOptions = (part: MotionBodyPart) =>
  isMotionBindingSupported(part)
    ? motionControlTypeOptions
    : motionControlTypeOptions.filter((option) => option.value === "ABS_JOINT");

const getMotionBindingOptions = (part: MotionBodyPart) => {
  void part;
  return motionBindingOptions.value;
};

const isMotionBindingReferenceValid = (part: MotionBodyPart): boolean => {
  const reference = getMotionActionDataReference(part);
  return !reference || motionBindingOptionValues.value.has(reference);
};

const hasInvalidMotionBindingReference = (part: MotionBodyPart): boolean =>
  Boolean(getMotionActionDataReference(part)) && !isMotionBindingReferenceValid(part);

const getMotionBindingModelValue = (part: MotionBodyPart): string =>
  isMotionBindingReferenceValid(part) ? getMotionActionDataReference(part) : "";

const toggleMotionBinding = (part: MotionBodyPart) => {
  if (isMotionBindingActive(part)) {
    clearMotionBinding(part);
    return;
  }
  activateMotionBinding(part);
};

const activateMotionBinding = (part: MotionBodyPart) => {
  if (upstreamQrNodes.value.length === 0) {
    showMotionBindingPlaceholder();
    return;
  }
  updateMotionControlType(part, "ABS_POSE");
  activeBindingParts.value = { ...activeBindingParts.value, [part]: true };
};

const updateMotionBindingReference = (part: MotionBodyPart, reference: string) => {
  if (!reference) {
    return;
  }
  updateMotionControlType(part, "ABS_POSE");
  setMotionActionDataReference(part, reference);
  activeBindingParts.value = { ...activeBindingParts.value, [part]: false };
};

const clearMotionBinding = (part: MotionBodyPart) => {
  clearMotionActionDataReference(part);
  activeBindingParts.value = { ...activeBindingParts.value, [part]: false };
};

const collectAncestorNodeIds = (
  nodeId: string,
  edges: WorkflowEdge[],
): Set<string> => {
  const reverse = new Map<string, string[]>();
  for (const edge of edges) {
    const list = reverse.get(edge.target) ?? [];
    list.push(edge.source);
    reverse.set(edge.target, list);
  }
  const visited = new Set<string>();
  const stack = [...(reverse.get(nodeId) ?? [])];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current || visited.has(current)) {
      continue;
    }
    visited.add(current);
    stack.push(...(reverse.get(current) ?? []));
  }
  return visited;
};

const readQrTargetPointNames = (node: WorkflowNode | null): string[] => {
  const raw = node?.params.targetPointNames;
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter((item): item is string => typeof item === "string" && Boolean(item.trim()));
};

const buildQrPoseActionDataReference = (node: WorkflowNode, targetPointName: string): string =>
  `$.variables.${node.displayName}.detail.outputs.action_data.${targetPointName}`;

watch(
  () => props.workflowNode,
  () => {
    ensureMotionDefaults();
  },
  { immediate: true },
);
</script>

<template>
  <div class="workflow-motion-config">
    <section class="workflow-motion-body">
      <div class="workflow-motion-part-switches">
        <el-checkbox
          v-for="part in motionBodyPartConfigs"
          :key="part.key"
          :model-value="getMotionEnabled(part.key)"
          @update:model-value="updateMotionEnabled(part.key, Boolean($event))"
        >
          {{ t(part.label) }}
        </el-checkbox>
      </div>

      <div class="workflow-motion-rows">
        <template v-for="part in motionBodyPartConfigs" :key="part.key">
          <div v-if="getMotionEnabled(part.key)" class="workflow-motion-card">
            <div class="workflow-motion-part-name">{{ t(part.label) }}</div>
            <el-select
              class="workflow-motion-control-select"
              :model-value="getMotionControlType(part.key)"
              @update:model-value="updateMotionControlType(part.key, $event)"
            >
              <el-option
                v-for="option in getMotionControlTypeOptions(part.key)"
                :key="option.value"
                :label="t(option.label)"
                :value="option.value"
              />
            </el-select>
            <div
              :class="[
                'workflow-motion-values',
                isMotionBindingShown(part.key)
                  ? 'workflow-motion-values--binding'
                  : `workflow-motion-values--${getMotionPartComponents(part.key).length}${
                      isMotionBindingSupported(part.key) ? '' : '-nobind'
                    }`,
              ]"
            >
              <template v-if="isMotionBindingShown(part.key)">
                <div class="workflow-motion-binding-select">
                  <!-- 绑定点位失效时：下拉框红框 + 悬停提示，不额外占行，保持单行布局。 -->
                  <el-tooltip
                    :content="t('当前绑定点位不属于二维码定位节点，请重新选择')"
                    :disabled="!hasInvalidMotionBindingReference(part.key)"
                    placement="top"
                  >
                    <el-select
                      :class="{
                        'workflow-motion-binding-select--invalid':
                          hasInvalidMotionBindingReference(part.key),
                      }"
                      :model-value="getMotionBindingModelValue(part.key)"
                      filterable
                      :placeholder="t('引用节点名称')"
                      @update:model-value="updateMotionBindingReference(part.key, String($event))"
                    >
                      <el-option
                        v-for="option in getMotionBindingOptions(part.key)"
                        :key="option.value"
                        :label="option.label"
                        :value="option.value"
                      />
                    </el-select>
                  </el-tooltip>
                </div>
              </template>
              <template v-else>
                <label
                  v-for="component in getMotionPartComponents(part.key)"
                  :key="`${part.key}-${component.label}`"
                  class="workflow-motion-value"
                  @copy.capture="copyMotionDataValue(part.key, component.index, $event)"
                  @paste.capture="pasteMotionDataValue(part.key, component.index, $event)"
                >
                  <span :class="['workflow-motion-axis', `workflow-motion-axis--${component.tone}`]">
                    {{ component.label }}
                  </span>
                  <el-input-number
                    :model-value="getMotionDataValue(part.key, component.index)"
                    controls-position="right"
                    inputmode="decimal"
                    :step="0.01"
                    :formatter="keepMotionNumberText"
                    :parser="keepMotionNumberText"
                    @update:model-value="
                      updateMotionDataValue(part.key, component.index, $event ?? undefined)
                    "
                  />
                </label>
              </template>
              <el-tooltip :content="t('获取当前位姿')" placement="top">
                <el-button
                  class="workflow-motion-pose-button"
                  text
                  type="primary"
                  :icon="Aim"
                  :loading="getMotionCurrentPoseLoading(part.key)"
                  :disabled="getMotionCurrentPoseLoading(part.key)"
                  :aria-label="t('获取当前位姿')"
                  @click="fillCurrentMotionPose(part.key)"
                />
              </el-tooltip>
              <el-tooltip
                v-if="isMotionBindingSupported(part.key)"
                :content="t('绑定变量')"
                placement="top"
              >
                <el-button
                  :class="[
                    'workflow-motion-map-button',
                    { 'workflow-motion-map-button--active': isMotionBindingActive(part.key) },
                  ]"
                  text
                  :icon="Connection"
                  :aria-label="t('绑定变量')"
                  @click="toggleMotionBinding(part.key)"
                />
              </el-tooltip>
            </div>
          </div>
        </template>
      </div>
    </section>

    <section class="workflow-motion-advanced">
      <button
        class="workflow-motion-advanced-header"
        type="button"
        @click="motionAdvancedOpen = !motionAdvancedOpen"
      >
        <span>{{ t("高级配置") }}</span>
        <el-icon>
          <component :is="motionAdvancedOpen ? ArrowDown : ArrowRight" />
        </el-icon>
      </button>

      <div v-show="motionAdvancedOpen" class="workflow-motion-advanced-body">
        <label class="workflow-motion-advanced-field">
          <span>{{ t("超时时长(s)") }}</span>
          <el-input-number
            :model-value="getMotionNumberParam('timeout')"
            :controls="false"
            :min="1"
            @update:model-value="updateMotionNumberParam('timeout', $event ?? undefined)"
          />
        </label>
        <label class="workflow-motion-advanced-field">
          <span>
            {{ t("移动速度") }}
            <b class="workflow-motion-required">*</b>
          </span>
          <el-slider
            :model-value="getMotionNumberParam('speed')"
            :min="motionSpeedLimits.min"
            :max="motionSpeedLimits.max"
            :step="motionSpeedLimits.step"
            @update:model-value="updateMotionNumberParam('speed', $event)"
          />
        </label>
      </div>
    </section>
  </div>
</template>
