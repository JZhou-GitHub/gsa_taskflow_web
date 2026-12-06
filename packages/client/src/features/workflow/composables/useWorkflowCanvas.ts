import type { DagValidationIssue, WorkflowNodeDefinition } from "@geniestudio/shared";
import { ElMessage } from "element-plus";
import { onMounted, onUnmounted, ref, type Ref } from "vue";
import { catalogDragMime } from "@/features/workflow/composables/useNodeCatalog";
import {
  getParallelBranches,
  getParallelBranchHeight,
  isAllowedLoopChildNodeType,
  isAllowedParallelChildNodeType,
  LOOP_NODE_CONTENT_TOP,
  LOOP_NODE_DEFAULT_HEIGHT,
  LOOP_NODE_DEFAULT_WIDTH,
  PARALLEL_NODE_DEFAULT_WIDTH,
  PARALLEL_NODE_HEADER_HEIGHT,
  type AddWorkflowNodeOptions,
  type WorkflowFlowEdge,
  type WorkflowFlowNode,
} from "@/features/workflow/composables/useWorkflowDag";
import { useI18n } from "@/i18n";
import { debugLog } from "@/utils/ipc";

type WorkflowCanvasDeps = {
  screenToFlowCoordinate: (position: { x: number; y: number }) => { x: number; y: number };
  nodes: Ref<WorkflowFlowNode[]>;
  edges: Ref<WorkflowFlowEdge[]>;
  selectedNodeId: Ref<string | null>;
  configDrawerOpen: Ref<boolean>;
  selectedNode: Ref<WorkflowFlowNode | null>;
  addWorkflowNode: (
    item: WorkflowNodeDefinition,
    position: { x: number; y: number },
    options?: AddWorkflowNodeOptions,
  ) => void;
  deleteNodeById: (id: string) => void;
  getCatalogItem: (type: string) => WorkflowNodeDefinition | undefined;
};

// 画布交互：从节点库新增 / 拖拽 / 点击选中 / 键盘删除 / 校验定位。
// 自带 keydown 监听生命周期；模板 ref 与 drop 高亮状态也由这里持有。
export const useWorkflowCanvas = (deps: WorkflowCanvasDeps) => {
  const {
    screenToFlowCoordinate,
    nodes,
    edges,
    selectedNodeId,
    configDrawerOpen,
    selectedNode,
    addWorkflowNode,
    deleteNodeById,
    getCatalogItem,
  } = deps;
  const { t } = useI18n();

  const draggingCatalogType = ref<string | null>(null);
  const canvasDropActive = ref(false);
  const workflowCanvasRef = ref<HTMLElement | null>(null);
  const suppressNextCatalogPointerUp = ref(false);

  const getCanvasCenterDropPosition = () => {
    const canvasRect = workflowCanvasRef.value?.getBoundingClientRect();
    if (!canvasRect) {
      const offset = nodes.value.length * 42;
      return { x: 96 + offset, y: 96 + offset };
    }

    const center = screenToFlowCoordinate({
      x: canvasRect.left + canvasRect.width / 2,
      y: canvasRect.top + canvasRect.height / 2,
    });
    const stagger = (nodes.value.length % 6) * 24;

    return {
      x: Math.round(center.x - 92 + stagger),
      y: Math.round(center.y - 48 + stagger),
    };
  };

  const addNodeFromCatalog = (item: WorkflowNodeDefinition) => {
    addWorkflowNode(item, getCanvasCenterDropPosition());
  };

  const readDimension = (value: unknown, fallback: number): number =>
    typeof value === "number" && Number.isFinite(value) ? value : fallback;

  const clampNumber = (value: number, min: number, max: number): number =>
    Math.min(Math.max(value, min), Math.max(min, max));

  const findLoopNodeAtPosition = (position: { x: number; y: number }) =>
    [...nodes.value].reverse().find((node) => {
      if (node.data.workflow.type !== "logic.loop" || node.data.workflow.ui.parentNode) {
        return false;
      }

      const width = readDimension(node.data.workflow.ui.width, LOOP_NODE_DEFAULT_WIDTH);
      const height = readDimension(node.data.workflow.ui.height, LOOP_NODE_DEFAULT_HEIGHT);
      return (
        position.x >= node.position.x &&
        position.x <= node.position.x + width &&
        position.y >= node.position.y &&
        position.y <= node.position.y + height
      );
    });

  const findParallelBranchAtPosition = (position: { x: number; y: number }) => {
    for (const node of [...nodes.value].reverse()) {
      if (node.data.workflow.type !== "logic.parallel" || node.data.workflow.ui.parentNode) {
        continue;
      }

      const width = readDimension(node.data.workflow.ui.width, PARALLEL_NODE_DEFAULT_WIDTH);
      const branches = getParallelBranches(node.data.workflow);
      const branchHeight = getParallelBranchHeight(node.data.workflow);
      const relativeX = position.x - node.position.x;
      const relativeY = position.y - node.position.y;
      const branchIndex = Math.floor((relativeY - PARALLEL_NODE_HEADER_HEIGHT) / branchHeight);

      if (
        relativeX < 0 ||
        relativeX > width ||
        relativeY < PARALLEL_NODE_HEADER_HEIGHT ||
        branchIndex < 0 ||
        branchIndex >= branches.length
      ) {
        continue;
      }

      return {
        node,
        branch: branches[branchIndex],
        branchIndex,
        branchHeight,
      };
    }

    return undefined;
  };

  const handleCatalogPointerUp = (event: PointerEvent, item: WorkflowNodeDefinition) => {
    if (event.button !== 0 || suppressNextCatalogPointerUp.value) {
      suppressNextCatalogPointerUp.value = false;
      return;
    }

    addNodeFromCatalog(item);
  };

  const handleCatalogDragStart = (event: DragEvent, item: WorkflowNodeDefinition) => {
    draggingCatalogType.value = item.type;
    canvasDropActive.value = false;
    suppressNextCatalogPointerUp.value = true;

    if (!event.dataTransfer) {
      return;
    }

    event.dataTransfer.effectAllowed = "copy";
    event.dataTransfer.setData(catalogDragMime, item.type);
    event.dataTransfer.setData("text/plain", item.type);
  };

  const handleCatalogDragEnd = () => {
    draggingCatalogType.value = null;
    canvasDropActive.value = false;
    window.setTimeout(() => {
      suppressNextCatalogPointerUp.value = false;
    }, 0);
  };

  const getDraggedCatalogItem = (event: DragEvent): WorkflowNodeDefinition | undefined => {
    const draggedType =
      event.dataTransfer?.getData(catalogDragMime) ||
      event.dataTransfer?.getData("text/plain") ||
      draggingCatalogType.value ||
      "";

    return draggedType ? getCatalogItem(draggedType) : undefined;
  };

  const isCatalogDragEvent = (event: DragEvent) => {
    const types = Array.from(event.dataTransfer?.types ?? []);
    return draggingCatalogType.value !== null || types.includes(catalogDragMime);
  };

  const handleCanvasDragOver = (event: DragEvent) => {
    if (!isCatalogDragEvent(event)) {
      return;
    }

    event.preventDefault();
    canvasDropActive.value = true;
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "copy";
    }
  };

  const handleCanvasDragLeave = (event: DragEvent) => {
    const currentTarget = event.currentTarget;
    const relatedTarget = event.relatedTarget;
    if (
      currentTarget instanceof HTMLElement &&
      relatedTarget instanceof Node &&
      currentTarget.contains(relatedTarget)
    ) {
      return;
    }

    canvasDropActive.value = false;
  };

  const handleCanvasDrop = (event: DragEvent) => {
    event.preventDefault();
    const item = getDraggedCatalogItem(event);
    draggingCatalogType.value = null;
    canvasDropActive.value = false;

    if (!item) {
      return;
    }

    const position = screenToFlowCoordinate({ x: event.clientX, y: event.clientY });
    const loopNode = findLoopNodeAtPosition(position);
    if (loopNode) {
      if (!isAllowedLoopChildNodeType(item.type)) {
        ElMessage.warning(t("循环内部暂只支持运动、力控、末端、代码、定时器节点"));
        return;
      }

      const width = readDimension(loopNode.data.workflow.ui.width, LOOP_NODE_DEFAULT_WIDTH);
      const height = readDimension(loopNode.data.workflow.ui.height, LOOP_NODE_DEFAULT_HEIGHT);
      const childPosition = {
        x: clampNumber(Math.round(position.x - loopNode.position.x - 92), 16, width - 204),
        y: clampNumber(
          Math.round(position.y - loopNode.position.y - 48),
          LOOP_NODE_CONTENT_TOP,
          height - 88,
        ),
      };
      addWorkflowNode(item, childPosition, { parentNodeId: loopNode.id });
      return;
    }

    const parallelBranch = findParallelBranchAtPosition(position);
    if (parallelBranch) {
      if (!isAllowedParallelChildNodeType(item)) {
        ElMessage.warning(t("并行画布暂不支持开始、结束或嵌套并行节点"));
        return;
      }

      const width = readDimension(
        parallelBranch.node.data.workflow.ui.width,
        PARALLEL_NODE_DEFAULT_WIDTH,
      );
      const branchTop =
        PARALLEL_NODE_HEADER_HEIGHT + parallelBranch.branchIndex * parallelBranch.branchHeight;
      const childPosition = {
        x: clampNumber(Math.round(position.x - parallelBranch.node.position.x - 92), 16, width - 204),
        y: clampNumber(
          Math.round(position.y - parallelBranch.node.position.y - 48),
          branchTop + 16,
          branchTop + parallelBranch.branchHeight - 88,
        ),
      };
      addWorkflowNode(item, childPosition, {
        parentNodeId: parallelBranch.node.id,
        parentBranchId: parallelBranch.branch.id,
      });
      return;
    }

    addWorkflowNode(item, {
      x: Math.round(position.x - 92),
      y: Math.round(position.y - 48),
    });
  };

  const updateSelectedDisplayName = (value: string | number) => {
    const node = selectedNode.value;
    if (!node) {
      return;
    }

    const displayName = String(value);
    node.data.workflow.displayName = displayName;
    node.data.displayName = displayName;
  };

  const deleteSelectedNode = () => {
    if (!selectedNodeId.value) {
      return;
    }

    deleteNodeById(selectedNodeId.value);
  };

  const handleNodeClick = (event: unknown) => {
    const nodeId = (event as { node?: { id?: string } }).node?.id;
    if (nodeId) {
      selectedNodeId.value = nodeId;
    }
  };

  const handleNodeDoubleClick = (event: unknown) => {
    const nodeId = (event as { node?: { id?: string } }).node?.id;
    if (!nodeId) {
      return;
    }

    selectedNodeId.value = nodeId;
    configDrawerOpen.value = true;
  };

  const closeConfigDrawer = () => {
    configDrawerOpen.value = false;
  };

  const handleEdgeClick = (event: unknown) => {
    const edgeId = (event as { edge?: { id?: string } }).edge?.id;
    if (!edgeId) {
      return;
    }

    selectedNodeId.value = null;
    closeConfigDrawer();
    debugLog("连线已选中", { edgeId });
  };

  const handlePaneClick = () => {
    selectedNodeId.value = null;
    closeConfigDrawer();
  };

  const isTextEditingTarget = (target: EventTarget | null) => {
    if (!(target instanceof HTMLElement)) {
      return false;
    }

    return Boolean(target.closest("input, textarea, select, [contenteditable='true']"));
  };

  const handleWorkflowKeydown = (event: KeyboardEvent) => {
    if (event.key !== "Delete" && event.key !== "Backspace") {
      return;
    }

    if (!selectedNodeId.value || isTextEditingTarget(event.target)) {
      return;
    }

    event.preventDefault();
    deleteSelectedNode();
  };

  const focusIssue = (issue: DagValidationIssue) => {
    if (issue.nodeId && nodes.value.some((node) => node.id === issue.nodeId)) {
      selectedNodeId.value = issue.nodeId;
      debugLog("已定位校验问题", issue);
      return;
    }

    if (issue.edgeId) {
      const edge = edges.value.find((item) => item.id === issue.edgeId);
      if (edge) {
        selectedNodeId.value = edge.source;
        debugLog("已定位连线校验问题", issue);
      }
    }
  };

  onMounted(() => {
    window.addEventListener("keydown", handleWorkflowKeydown);
  });

  onUnmounted(() => {
    window.removeEventListener("keydown", handleWorkflowKeydown);
  });

  return {
    workflowCanvasRef,
    canvasDropActive,
    addNodeFromCatalog,
    handleCatalogPointerUp,
    handleCatalogDragStart,
    handleCatalogDragEnd,
    handleCanvasDragOver,
    handleCanvasDragLeave,
    handleCanvasDrop,
    updateSelectedDisplayName,
    closeConfigDrawer,
    handleNodeClick,
    handleNodeDoubleClick,
    handleEdgeClick,
    handlePaneClick,
    focusIssue,
  };
};
