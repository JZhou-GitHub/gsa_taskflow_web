<script setup lang="ts">
import "@/features/workflow/styles/components/config-panel.css";
import "@/features/workflow/styles/shared.css";
import { Close, EditPen, Plus } from "@element-plus/icons-vue";
import { computed, nextTick, ref, watch } from "vue";
import type { WorkflowEdge, WorkflowNode, WorkflowNodeDefinition } from "@geniestudio/shared";
import WorkflowCodeConfig from "@/features/workflow/components/WorkflowCodeConfig.vue";
import WorkflowConditionConfig from "@/features/workflow/components/WorkflowConditionConfig.vue";
import WorkflowEndEffectorConfig from "@/features/workflow/components/WorkflowEndEffectorConfig.vue";
import WorkflowForceControlConfig from "@/features/workflow/components/WorkflowForceControlConfig.vue";
import WorkflowHighPrecisionNavigationConfig from "@/features/workflow/components/WorkflowHighPrecisionNavigationConfig.vue";
import WorkflowMotionConfig from "@/features/workflow/components/WorkflowMotionConfig.vue";
import WorkflowNodeConfigFields from "@/features/workflow/components/WorkflowNodeConfigFields.vue";
import WorkflowQrPoseConfig from "@/features/workflow/components/WorkflowQrPoseConfig.vue";
import { useI18n } from "@/i18n";

// 节点配置面板：只承载当前节点可编辑字段，节点说明/校验/YAML/联调等信息放在页面级信息抽屉。
// 直接读写传入的 selectedWorkflowNode.params，与画布状态保持同一份响应式数据。
const props = defineProps<{
  selectedWorkflowNode: WorkflowNode | null;
  workflowNodes: WorkflowNode[];
  workflowEdges: WorkflowEdge[];
  getCatalogItem: (type: string) => WorkflowNodeDefinition | undefined;
}>();

const emit = defineEmits<{
  close: [];
  deleteConditionBranch: [nodeId: string, branchId: string];
  updateDisplayName: [value: string | number];
}>();

const { t, td } = useI18n();

const selectedNodeDefinition = computed(() =>
  props.selectedWorkflowNode ? props.getCatalogItem(props.selectedWorkflowNode.type) : undefined,
);
const isSelectedMotionPlanNode = computed(
  () => props.selectedWorkflowNode?.type === "action.motion_plan_skill",
);
const isSelectedForceControlNode = computed(
  () => props.selectedWorkflowNode?.type === "action.force_control_skill",
);
const isSelectedEndEffectorNode = computed(
  () => props.selectedWorkflowNode?.type === "action.control_end_effector_skill",
);
const isSelectedCodeNode = computed(
  () => props.selectedWorkflowNode?.type === "action.script_skill",
);
const isSelectedQrPoseNode = computed(
  () => props.selectedWorkflowNode?.type === "action.qr_pose_skill",
);
const isSelectedHighPrecisionNavigationNode = computed(
  () => props.selectedWorkflowNode?.type === "action.high_precision_navigation_skill",
);
const isSelectedConditionNode = computed(
  () => props.selectedWorkflowNode?.type === "logic.condition",
);
const selectedConfigFields = computed(() => selectedNodeDefinition.value?.configFields ?? []);

// 节点名称编辑：标题上默认展示名称 + 修改图标，点击图标切换为输入框，失焦/回车提交，Esc 取消。
const isEditingName = ref(false);
const nameDraft = ref("");
const nameInputRef = ref<{ focus: () => void } | null>(null);

const startEditingName = () => {
  if (!props.selectedWorkflowNode) {
    return;
  }
  nameDraft.value = props.selectedWorkflowNode.displayName;
  isEditingName.value = true;
  void nextTick(() => nameInputRef.value?.focus());
};

const commitName = () => {
  if (!isEditingName.value || !props.selectedWorkflowNode) {
    return;
  }
  isEditingName.value = false;
  const nextName = nameDraft.value.trim();
  if (!nextName || nextName === props.selectedWorkflowNode.displayName) {
    return;
  }
  emit("updateDisplayName", nextName);
};

const cancelEditName = () => {
  isEditingName.value = false;
  nameDraft.value = "";
};

// 切换选中节点时退出编辑态，避免草稿串到其它节点。
watch(
  () => props.selectedWorkflowNode,
  () => {
    isEditingName.value = false;
    nameDraft.value = "";
  },
);
</script>

<template>
  <div class="workflow-config-header">
    <div v-if="selectedWorkflowNode" class="workflow-config-title">
      <template v-if="!isEditingName">
        <span class="workflow-config-title-text" :title="selectedWorkflowNode.displayName">
          {{ td(selectedWorkflowNode.displayName) }}
        </span>
        <el-button
          text
          circle
          size="small"
          class="workflow-config-title-edit"
          :icon="EditPen"
          :aria-label="t('修改节点名称')"
          @click="startEditingName"
        />
      </template>
      <el-input
        v-else
        ref="nameInputRef"
        v-model="nameDraft"
        class="workflow-config-title-input"
        maxlength="40"
        show-word-limit
        @keyup.enter="commitName"
        @keyup.esc="cancelEditName"
        @blur="commitName"
      />
    </div>
    <div v-else class="workflow-panel-title">{{ t("配置") }}</div>
    <el-button
      text
      circle
      :icon="Close"
      :aria-label="t('关闭配置')"
      @click="$emit('close')"
    />
  </div>

  <div v-if="selectedWorkflowNode" class="workflow-form">
    <el-form label-position="top">
      <WorkflowMotionConfig
        v-if="isSelectedMotionPlanNode"
        :workflow-node="selectedWorkflowNode"
        :workflow-nodes="workflowNodes"
        :workflow-edges="workflowEdges"
      />

      <WorkflowForceControlConfig
        v-else-if="isSelectedForceControlNode"
        :workflow-node="selectedWorkflowNode"
      />

      <WorkflowEndEffectorConfig
        v-else-if="isSelectedEndEffectorNode"
        :workflow-node="selectedWorkflowNode"
      />

      <WorkflowCodeConfig
        v-else-if="isSelectedCodeNode"
        :workflow-node="selectedWorkflowNode"
        :workflow-nodes="workflowNodes"
        :workflow-edges="workflowEdges"
        :get-catalog-item="getCatalogItem"
      />

      <WorkflowQrPoseConfig
        v-else-if="isSelectedQrPoseNode"
        :workflow-node="selectedWorkflowNode"
      />

      <WorkflowHighPrecisionNavigationConfig
        v-else-if="isSelectedHighPrecisionNavigationNode"
        :workflow-node="selectedWorkflowNode"
      />

      <WorkflowConditionConfig
        v-else-if="isSelectedConditionNode"
        :workflow-node="selectedWorkflowNode"
        :workflow-nodes="workflowNodes"
        :workflow-edges="workflowEdges"
        :get-catalog-item="getCatalogItem"
        @delete-branch="(nodeId, branchId) => emit('deleteConditionBranch', nodeId, branchId)"
      />

      <WorkflowNodeConfigFields
        v-else
        :workflow-node="selectedWorkflowNode"
        :fields="selectedConfigFields"
      />
    </el-form>
  </div>

  <div v-else class="workflow-empty-config">
    <el-icon><Plus /></el-icon>
    <span>{{ t("选择一个节点后编辑配置") }}</span>
  </div>
</template>
