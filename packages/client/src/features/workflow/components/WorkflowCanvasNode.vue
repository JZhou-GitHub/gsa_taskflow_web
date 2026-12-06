<script setup lang="ts">
import "@/features/workflow/styles/components/canvas-node.css";
import {
  CircleCheckFilled,
  CircleCloseFilled,
  Delete,
  Loading,
  MoreFilled,
  Plus,
  VideoPause,
  VideoPlay,
} from "@element-plus/icons-vue";
import { Handle, Position, useVueFlow } from "@vue-flow/core";
import {
  normalizeConditionBranches,
  type ConditionBranch,
  type WorkflowNode,
} from "@geniestudio/shared";
import { computed, onUnmounted, ref } from "vue";
import {
  LOOP_NODE_DEFAULT_HEIGHT,
  LOOP_NODE_DEFAULT_WIDTH,
  PARALLEL_NODE_DEFAULT_WIDTH,
  PARALLEL_NODE_HEADER_HEIGHT,
  PARALLEL_NODE_MIN_BRANCHES,
  getParallelBranches,
  getParallelBranchHeight,
  getParallelNodeDefaultHeight,
} from "@/features/workflow/composables/useWorkflowDag";
import { getWorkflowNodeIconMeta } from "@/features/workflow/utils/nodeIcons";
import { useI18n } from "@/i18n";

interface WorkflowCanvasNodeData {
  workflow: WorkflowNode;
  category: "special" | "action" | "logic";
  nodeId: string;
  displayName: string;
  nodeType: string;
  runStatus?: "RUNNING" | "OVER" | "ERROR" | "CANCELED";
  deletable: boolean;
  onDelete: (nodeId: string) => void;
  onResizeContainerNode: (nodeId: string, width: number, height: number) => void;
  onAddParallelBranch: (nodeId: string) => void;
  onDeleteParallelBranch: (nodeId: string, branchId: string) => void;
  singleNodeDebuggable: boolean;
  onRunSingleNode?: (nodeId: string) => void;
  isSingleNodeRunDisabled?: () => boolean;
  isSingleNodeDebugging?: (nodeId: string) => boolean;
}

const props = defineProps<{
  data: WorkflowCanvasNodeData;
}>();

const { t, td } = useI18n();

const canReceiveInput = (nodeType: string) => nodeType !== "special.start";
const canEmitOutput = (nodeType: string) => nodeType !== "special.end";
const isLoopNode = computed(() => props.data.nodeType === "logic.loop");
const isParallelNode = computed(() => props.data.nodeType === "logic.parallel");
const isConditionNode = computed(() => props.data.nodeType === "logic.condition");
const isContainerNode = computed(() => isLoopNode.value || isParallelNode.value);
const resizing = ref(false);
const { viewport } = useVueFlow();

const CONDITION_NODE_HEADER_HEIGHT = 75;
const CONDITION_NODE_DIVIDER_HEIGHT = 1;
const CONDITION_NODE_BRANCH_ROW_HEIGHT = 40;

type ResizeState = {
  pointerId: number;
  startX: number;
  startY: number;
  startWidth: number;
  startHeight: number;
  userSelect: string;
};

let resizeState: ResizeState | null = null;

const readNumber = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const parallelBranches = computed(() => getParallelBranches(props.data.workflow));
const parallelBranchHeight = computed(() => getParallelBranchHeight(props.data.workflow));
const canDeleteParallelBranch = computed(
  () => parallelBranches.value.length > PARALLEL_NODE_MIN_BRANCHES,
);

const getContainerDefaultWidth = (): number =>
  isParallelNode.value ? PARALLEL_NODE_DEFAULT_WIDTH : LOOP_NODE_DEFAULT_WIDTH;

const getContainerDefaultHeight = (): number =>
  isParallelNode.value
    ? getParallelNodeDefaultHeight(parallelBranches.value.length)
    : LOOP_NODE_DEFAULT_HEIGHT;

const containerNodeStyle = computed(() =>
  isContainerNode.value
    ? {
        width: `${readNumber(props.data.workflow.ui.width, getContainerDefaultWidth())}px`,
        height: `${readNumber(props.data.workflow.ui.height, getContainerDefaultHeight())}px`,
      }
    : undefined,
);

const nodeIconMeta = computed(() => getWorkflowNodeIconMeta(props.data.nodeType));
const conditionBranches = computed(() =>
  normalizeConditionBranches(props.data.workflow.params.branches ?? props.data.workflow.params),
);
const showSingleNodeRunButton = computed(
  () => props.data.singleNodeDebuggable && typeof props.data.onRunSingleNode === "function",
);
const singleNodeDebugging = computed(
  () => props.data.isSingleNodeDebugging?.(props.data.nodeId) === true,
);
const singleNodeRunUnavailable = computed(() => props.data.isSingleNodeRunDisabled?.() === true);
const singleNodeRunTitle = computed(() =>
  singleNodeDebugging.value ? t("单节点调测中") : t("单节点调测"),
);
const resizeTitle = computed(() =>
  isParallelNode.value ? t("调整并行容器大小") : t("调整循环容器大小"),
);

const handleNodeCommand = (command: string) => {
  if (command === "delete") {
    props.data.onDelete(props.data.nodeId);
  }
};

const handleRunSingleNode = () => {
  if (singleNodeRunUnavailable.value || singleNodeDebugging.value) {
    return;
  }
  props.data.onRunSingleNode?.(props.data.nodeId);
};

const handleAddParallelBranch = () => {
  props.data.onAddParallelBranch(props.data.nodeId);
};

const handleDeleteParallelBranch = (branchId: string) => {
  props.data.onDeleteParallelBranch(props.data.nodeId, branchId);
};

const getParallelBranchStyle = (index: number) => ({
  top: `${index * parallelBranchHeight.value}px`,
  height: `${parallelBranchHeight.value}px`,
});

const getConditionBranchName = (branch: ConditionBranch, index: number): string =>
  branch.name.trim() || `分支${index + 1}`;

const getConditionBranchHandleTop = (index: number): string =>
  `${
    CONDITION_NODE_HEADER_HEIGHT +
    CONDITION_NODE_DIVIDER_HEIGHT +
    index * CONDITION_NODE_BRANCH_ROW_HEIGHT +
    CONDITION_NODE_BRANCH_ROW_HEIGHT / 2
  }px`;

const runStatusMeta = computed(() => {
  if (props.data.runStatus === "RUNNING") {
    return {
      label: t("进行中"),
      icon: Loading,
    };
  }
  if (props.data.runStatus === "OVER") {
    return {
      label: t("完成"),
      icon: CircleCheckFilled,
    };
  }
  if (props.data.runStatus === "ERROR") {
    return {
      label: t("异常"),
      icon: CircleCloseFilled,
    };
  }
  if (props.data.runStatus === "CANCELED") {
    return {
      label: t("已停止"),
      icon: VideoPause,
    };
  }
  return null;
});

const stopResize = () => {
  if (!resizeState) {
    return;
  }

  document.body.style.userSelect = resizeState.userSelect;
  window.removeEventListener("pointermove", handleResizePointerMove);
  window.removeEventListener("pointerup", handleResizePointerUp);
  window.removeEventListener("pointercancel", handleResizePointerUp);
  resizeState = null;
  resizing.value = false;
};

const handleResizePointerMove = (event: PointerEvent) => {
  if (!resizeState || event.pointerId !== resizeState.pointerId) {
    return;
  }

  event.preventDefault();
  const zoom = viewport.value.zoom || 1;
  props.data.onResizeContainerNode(
    props.data.nodeId,
    resizeState.startWidth + (event.clientX - resizeState.startX) / zoom,
    resizeState.startHeight + (event.clientY - resizeState.startY) / zoom,
  );
};

const handleResizePointerUp = (event: PointerEvent) => {
  if (!resizeState || event.pointerId !== resizeState.pointerId) {
    return;
  }

  stopResize();
};

const handleResizePointerDown = (event: PointerEvent) => {
  if (!isContainerNode.value || event.button !== 0) {
    return;
  }

  event.preventDefault();
  event.stopPropagation();
  resizeState = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    startWidth: readNumber(props.data.workflow.ui.width, getContainerDefaultWidth()),
    startHeight: readNumber(props.data.workflow.ui.height, getContainerDefaultHeight()),
    userSelect: document.body.style.userSelect,
  };
  document.body.style.userSelect = "none";
  resizing.value = true;
  window.addEventListener("pointermove", handleResizePointerMove, { passive: false });
  window.addEventListener("pointerup", handleResizePointerUp);
  window.addEventListener("pointercancel", handleResizePointerUp);
};

onUnmounted(stopResize);
</script>

<template>
  <div
    :class="[
      'workflow-canvas-node',
      `workflow-canvas-node--${data.category}`,
      { 'workflow-canvas-node--loop': isLoopNode },
      { 'workflow-canvas-node--parallel': isParallelNode },
      { 'workflow-canvas-node--condition': isConditionNode },
      { 'workflow-canvas-node--single-node-debuggable': showSingleNodeRunButton },
      { 'workflow-canvas-node--resizing': resizing },
      data.runStatus ? `workflow-canvas-node--${data.runStatus.toLowerCase()}` : '',
    ]"
    :style="containerNodeStyle"
  >
    <Handle
      v-if="canReceiveInput(data.nodeType)"
      id="target"
      type="target"
      :position="Position.Left"
      class="workflow-handle workflow-handle--target"
    />

    <template v-if="isContainerNode">
      <div
        :class="[
          'workflow-loop-node-header',
          { 'workflow-parallel-node-header': isParallelNode },
        ]"
      >
        <div
          :class="[
            'workflow-node-icon',
            'workflow-loop-node-icon',
            `workflow-node-icon--${nodeIconMeta.tone}`,
          ]"
          aria-hidden="true"
        >
          <el-icon><component :is="nodeIconMeta.icon" /></el-icon>
        </div>
        <div>
          <div class="workflow-node-title">{{ td(data.displayName) }}</div>
          <div class="workflow-node-type">{{ t("拖入节点至下面区域") }}</div>
          <div
            v-if="runStatusMeta"
            class="workflow-node-run-status"
            :title="runStatusMeta.label"
            :aria-label="runStatusMeta.label"
          >
            <el-icon><component :is="runStatusMeta.icon" /></el-icon>
          </div>
        </div>
        <button
          v-if="isParallelNode"
          class="workflow-parallel-add-branch nodrag nopan"
          type="button"
          :title="t('添加并行画布')"
          :aria-label="t('添加并行画布')"
          @click.stop="handleAddParallelBranch"
          @mousedown.stop
          @dblclick.stop
        >
          <el-icon><Plus /></el-icon>
        </button>
      </div>
      <div v-if="isLoopNode" class="workflow-loop-node-body" />
      <div v-else class="workflow-parallel-node-body">
        <div
          v-for="(branch, index) in parallelBranches"
          :key="branch.id"
          class="workflow-parallel-branch"
          :style="getParallelBranchStyle(index)"
        >
          <button
            v-if="canDeleteParallelBranch"
            class="workflow-parallel-branch-delete nodrag nopan"
            type="button"
            :title="t('删除并行画布')"
            :aria-label="t('删除并行画布')"
            @click.stop="handleDeleteParallelBranch(branch.id)"
            @mousedown.stop
            @dblclick.stop
          >
            <el-icon><Delete /></el-icon>
          </button>
        </div>
      </div>
      <div class="workflow-loop-resize-marker workflow-loop-resize-marker--left" aria-hidden="true" />
      <button
        class="workflow-loop-resize-handle nodrag"
        type="button"
        :title="resizeTitle"
        :aria-label="resizeTitle"
        @pointerdown="handleResizePointerDown"
        @click.stop
        @dblclick.stop
      >
        <span class="workflow-loop-resize-marker workflow-loop-resize-marker--right" />
      </button>
    </template>
    <template v-else-if="isConditionNode">
      <div class="workflow-condition-node-main">
        <div class="workflow-condition-node-icon" aria-hidden="true">IF</div>
        <div class="workflow-node-content">
          <div class="workflow-node-title">{{ td(data.displayName) }}</div>
          <div
            v-if="runStatusMeta"
            class="workflow-node-run-status"
            :title="runStatusMeta.label"
            :aria-label="runStatusMeta.label"
          >
            <el-icon><component :is="runStatusMeta.icon" /></el-icon>
          </div>
        </div>
      </div>
      <div class="workflow-condition-node-divider" aria-hidden="true" />
      <div class="workflow-condition-node-branches">
        <div
          v-for="(branch, index) in conditionBranches"
          :key="branch.id"
          class="workflow-condition-node-branch"
        >
          <span class="workflow-condition-node-branch-label">
            {{ td(getConditionBranchName(branch, index)) }}
          </span>
          <Handle
            :id="branch.id"
            type="source"
            :position="Position.Right"
            :style="{ top: getConditionBranchHandleTop(index) }"
            class="workflow-handle workflow-handle--source workflow-condition-branch-source"
          />
        </div>
      </div>
    </template>
    <template v-else>
      <div class="workflow-node-main">
        <div
          :class="[
            'workflow-node-icon',
            `workflow-node-icon--${nodeIconMeta.tone}`,
          ]"
          aria-hidden="true"
        >
          <el-icon><component :is="nodeIconMeta.icon" /></el-icon>
        </div>
        <div class="workflow-node-content">
          <div class="workflow-node-title">{{ td(data.displayName) }}</div>
          <div
            v-if="runStatusMeta"
            class="workflow-node-run-status"
            :title="runStatusMeta.label"
            :aria-label="runStatusMeta.label"
          >
            <el-icon><component :is="runStatusMeta.icon" /></el-icon>
          </div>
        </div>
      </div>
    </template>

    <el-tooltip
      v-if="showSingleNodeRunButton"
      :content="singleNodeRunTitle"
      placement="top"
    >
      <button
        :class="[
          'workflow-node-debug-run',
          'nodrag',
          'nopan',
          { 'workflow-node-debug-run--disabled': singleNodeRunUnavailable },
          { 'workflow-node-debug-run--loading': singleNodeDebugging },
        ]"
        type="button"
        :title="singleNodeRunTitle"
        :aria-label="singleNodeRunTitle"
        :aria-disabled="singleNodeRunUnavailable || singleNodeDebugging"
        :disabled="singleNodeRunUnavailable || singleNodeDebugging"
        @click.stop="handleRunSingleNode"
        @mousedown.stop
        @dblclick.stop
      >
        <el-icon><component :is="singleNodeDebugging ? Loading : VideoPlay" /></el-icon>
      </button>
    </el-tooltip>

    <el-dropdown
      v-if="data.deletable"
      class="workflow-node-menu"
      trigger="click"
      placement="bottom-end"
      @command="handleNodeCommand"
      @click.stop
      @mousedown.stop
      @dblclick.stop
    >
      <button
        class="workflow-node-menu-trigger"
        type="button"
        :title="t('更多操作')"
        :aria-label="t('更多操作')"
      >
        <el-icon><MoreFilled /></el-icon>
      </button>
      <template #dropdown>
        <el-dropdown-menu>
          <el-dropdown-item command="delete" class="workflow-node-menu-item--danger">
            <el-icon><Delete /></el-icon>
            <span>{{ t("删除") }}</span>
          </el-dropdown-item>
        </el-dropdown-menu>
      </template>
    </el-dropdown>

    <Handle
      v-if="canEmitOutput(data.nodeType) && !isConditionNode"
      id="source"
      type="source"
      :position="Position.Right"
      class="workflow-handle workflow-handle--source"
    />
  </div>
</template>
