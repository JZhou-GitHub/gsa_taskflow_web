<script setup lang="ts">
import "@/features/workflow/styles/components/canvas-edge.css";
import { Delete } from "@element-plus/icons-vue";
import {
  BaseEdge,
  EdgeLabelRenderer,
  getSmoothStepPath,
  type EdgeProps,
} from "@vue-flow/core";
import { computed, type CSSProperties } from "vue";
import type { FlowEdgeData } from "@/features/workflow/composables/useWorkflowDag";
import { useI18n } from "@/i18n";

const props = defineProps<EdgeProps<FlowEdgeData>>();
const { t } = useI18n();

const edgePath = computed(() => {
  const [path, labelX, labelY] = getSmoothStepPath({
    sourceX: props.sourceX,
    sourceY: props.sourceY,
    sourcePosition: props.sourcePosition,
    targetX: props.targetX,
    targetY: props.targetY,
    targetPosition: props.targetPosition,
  });

  return { path, labelX, labelY };
});

const deleteButtonStyle = computed<CSSProperties>(() => ({
  transform: `translate(-50%, -50%) translate(${edgePath.value.labelX}px, ${edgePath.value.labelY}px)`,
}));

const deleteEdge = () => {
  props.data.onDelete(props.data.edgeId || props.id);
};
</script>

<template>
  <BaseEdge
    :id="id"
    :path="edgePath.path"
    :marker-start="markerStart"
    :marker-end="markerEnd"
    :interaction-width="interactionWidth"
    :class="['workflow-canvas-edge-path', { 'workflow-canvas-edge-path--selected': selected }]"
  />

  <EdgeLabelRenderer>
    <button
      v-if="selected"
      type="button"
      class="workflow-edge-delete nodrag nopan"
      :style="deleteButtonStyle"
      :title="t('删除连线')"
      :aria-label="t('删除连线')"
      @click.stop="deleteEdge"
      @pointerdown.stop
      @mousedown.stop
      @dblclick.stop
    >
      <el-icon><Delete /></el-icon>
    </button>
  </EdgeLabelRenderer>
</template>
