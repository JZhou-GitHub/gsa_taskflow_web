/**
 * 工作流 DAG 状态管理——画布节点/连线 CRUD、校验、与 Vue Flow 的双向转换。
 */

import {
  getPublicWorkflowNodeOutputs,
  isSingleNodeDebuggableType,
  isTaskflowNodeTypeAllowedInLoop,
  summarizeWorkflowDag,
  validateWorkflowDag,
  type WorkflowDag,
  type WorkflowEdge,
  type WorkflowNode,
  type WorkflowNodeDefinition,
  type WorkflowParallelBranch,
} from "@geniestudio/shared";
import { ElMessage } from "element-plus";
import { computed, ref, type Ref } from "vue";
import { useI18n } from "@/i18n";
import { debugLog } from "@/utils/ipc";

/**
 * Vue Flow 节点数据——画布上每个节点的渲染数据。
 */
export type FlowNodeData = {
  /** 底层 WorkflowNode */
  workflow: WorkflowNode;
  /** 节点分类 */
  category: WorkflowNode["category"];
  /** 节点 ID（冗余字段，方便模板绑定） */
  nodeId: string;
  /** 显示名称 */
  displayName: string;
  /** 节点类型 */
  nodeType: string;
  /** 运行时状态（执行监控过程中注入） */
  runStatus?: "RUNNING" | "OVER" | "ERROR" | "CANCELED";
  /** 是否允许删除（开始节点不可删除） */
  deletable: boolean;
  /** 删除回调 */
  onDelete: (nodeId: string) => void;
  /** 循环容器尺寸调整回调 */
  onResizeContainerNode: (nodeId: string, width: number, height: number) => void;
  /** 并行节点新增分支画布 */
  onAddParallelBranch: (nodeId: string) => void;
  /** 并行节点删除分支画布 */
  onDeleteParallelBranch: (nodeId: string, branchId: string) => void;
  /** 是否允许显示单节点调测入口 */
  singleNodeDebuggable: boolean;
  /** 单节点调测回调 */
  onRunSingleNode?: (nodeId: string) => void;
  /** 是否已有执行正在进行 */
  isSingleNodeRunDisabled?: () => boolean;
  /** 当前节点是否正在单节点调测 */
  isSingleNodeDebugging?: (nodeId: string) => boolean;
};

/** Vue Flow 连接事件参数 */
export type FlowConnection = {
  source?: string | null;
  target?: string | null;
  sourceHandle?: string | null;
  targetHandle?: string | null;
};

/** Vue Flow 边数据 */
export type FlowEdgeData = {
  edgeId: string;
  onDelete: (edgeId: string) => void;
};

/** Vue Flow 节点——供 `useVueFlow` 使用的格式 */
export type WorkflowFlowNode = {
  id: string;
  type: "workflow";
  position: { x: number; y: number };
  parentNode?: string;
  extent?: "parent";
  selectable?: boolean;
  style?: Record<string, string | number>;
  zIndex?: number;
  data: FlowNodeData;
};

/** Vue Flow 边——供 `useVueFlow` 使用的格式 */
export type WorkflowFlowEdge = {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string;
  targetHandle?: string;
  type: "workflow";
  animated: boolean;
  zIndex?: number;
  data: FlowEdgeData;
};

/** 外部依赖——由调用方（页面组件）注入 */
type WorkflowDagDeps = {
  /** 节点目录（响应式引用） */
  catalog: Ref<WorkflowNodeDefinition[]>;
  /** 按 type 查找节点定义 */
  getCatalogItem: (type: string) => WorkflowNodeDefinition | undefined;
  /** 获取节点定义的显示标签（含覆写） */
  getCatalogDisplayLabel: (item: WorkflowNodeDefinition) => string;
  /** 单节点调测回调 */
  onRunSingleNode?: (nodeId: string) => void;
  /** 是否已有执行正在进行 */
  isSingleNodeRunDisabled?: () => boolean;
  /** 当前节点是否正在单节点调测 */
  isSingleNodeDebugging?: (nodeId: string) => boolean;
};

export const LOOP_NODE_DEFAULT_WIDTH = 584;
export const LOOP_NODE_DEFAULT_HEIGHT = 260;
export const LOOP_NODE_CONTENT_TOP = 76;
export const LOOP_NODE_MIN_WIDTH = 360;
export const LOOP_NODE_MIN_HEIGHT = 180;
export const PARALLEL_NODE_DEFAULT_WIDTH = 760;
export const PARALLEL_NODE_HEADER_HEIGHT = 72;
export const PARALLEL_BRANCH_DEFAULT_HEIGHT = 150;
export const PARALLEL_BRANCH_MIN_HEIGHT = 120;
export const PARALLEL_NODE_MIN_WIDTH = 480;
export const PARALLEL_NODE_MIN_BRANCHES = 2;
const LOOP_INTERNAL_EDGE_Z_INDEX = 2;

export type AddWorkflowNodeOptions = {
  parentNodeId?: string;
  parentBranchId?: string;
};

export const isAllowedLoopChildNodeType = (type: string): boolean =>
  isTaskflowNodeTypeAllowedInLoop(type);

export const isAllowedParallelChildNodeType = (
  item: Pick<WorkflowNodeDefinition, "category" | "type">,
): boolean => item.category !== "special" && item.type !== "logic.parallel";

const readFiniteNumber = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const createParallelBranch = (index: number): WorkflowParallelBranch => ({
  id: `branch-${index + 1}`,
  label: `分支${index + 1}`,
});

export const createDefaultParallelBranches = (): WorkflowParallelBranch[] =>
  Array.from({ length: PARALLEL_NODE_MIN_BRANCHES }, (_, index) => createParallelBranch(index));

export const normalizeParallelBranches = (
  branches: WorkflowParallelBranch[] | undefined,
): WorkflowParallelBranch[] => {
  const normalized: WorkflowParallelBranch[] = (Array.isArray(branches) ? branches : [])
    .map((branch, index) => ({
      id: typeof branch.id === "string" && branch.id.trim() ? branch.id : `branch-${index + 1}`,
      label: typeof branch.label === "string" && branch.label.trim() ? branch.label : `分支${index + 1}`,
    }))
    .filter((branch, index, array) => array.findIndex((item) => item.id === branch.id) === index);

  while (normalized.length < PARALLEL_NODE_MIN_BRANCHES) {
    normalized.push(createParallelBranch(normalized.length));
  }

  return normalized;
};

export const getParallelBranches = (node: WorkflowNode): WorkflowParallelBranch[] =>
  normalizeParallelBranches(node.ui.parallelBranches);

export const getParallelNodeDefaultHeight = (
  branchCount = PARALLEL_NODE_MIN_BRANCHES,
): number =>
  PARALLEL_NODE_HEADER_HEIGHT +
  Math.max(PARALLEL_NODE_MIN_BRANCHES, branchCount) * PARALLEL_BRANCH_DEFAULT_HEIGHT;

export const getParallelNodeMinHeight = (branchCount: number): number =>
  PARALLEL_NODE_HEADER_HEIGHT +
  Math.max(PARALLEL_NODE_MIN_BRANCHES, branchCount) * PARALLEL_BRANCH_MIN_HEIGHT;

export const getParallelBranchHeight = (node: WorkflowNode): number => {
  const branches = getParallelBranches(node);
  const nodeHeight = readFiniteNumber(node.ui.height, getParallelNodeDefaultHeight(branches.length));
  const contentHeight = Math.max(0, nodeHeight - PARALLEL_NODE_HEADER_HEIGHT);
  return Math.max(PARALLEL_BRANCH_MIN_HEIGHT, Math.round(contentHeight / branches.length));
};

// DAG 画布状态：节点/连线、校验、以及与持久化 YAML 之间的双向转换。
// 画布交互（拖拽、键盘、点击）仍留在页面，这里只负责结构与数据边界。
export const useWorkflowDag = (deps: WorkflowDagDeps) => {
  const {
    catalog,
    getCatalogItem,
    getCatalogDisplayLabel,
    onRunSingleNode,
    isSingleNodeRunDisabled,
    isSingleNodeDebugging,
  } = deps;
  const { t } = useI18n();

  // ====================== 响应式状态 ======================

  /** 画布节点列表 */
  const nodes = ref<WorkflowFlowNode[]>([]);
  /** 画布边列表 */
  const edges = ref<WorkflowFlowEdge[]>([]);
  /** 当前选中的节点 ID */
  const selectedNodeId = ref<string | null>(null);
  /** 配置抽屉是否打开 */
  const configDrawerOpen = ref(false);

  // ====================== 节点创建 ======================

  /** 生成唯一节点 ID：`{type}-{timestamp}-{random}` */
  const createNodeId = (type: string) =>
    `${type}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;

  /**
   * 深拷贝 JSON 兼容值——用于隔离节点定义中的 defaultParams/outputs，
   * 避免多个节点共享同一个引用。
   */
  const cloneJsonValue = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

  /**
   * 生成不重复的 displayName。
   *
   * 规则：
   * - special 节点直接使用基础名称（如"开始"、"结束"）
   * - 其他节点：使用 `{基础名称}{序号}` 格式，如 "调整位姿1"、"调整位姿2"
   * - 序号从 1 开始，自动跳过已占用的编号
   */
  const createUniqueDisplayName = (item: WorkflowNodeDefinition): string => {
    const baseName = getCatalogDisplayLabel(item);
    if (item.category === "special") {
      return baseName;
    }

    // 收集当前画布上同类型节点的已用序号
    const usedIndexes = new Set<number>();
    for (const node of nodes.value) {
      if (node.data.workflow.type !== item.type) {
        continue;
      }
      const displayName = node.data.workflow.displayName.trim();
      if (displayName === baseName) {
        usedIndexes.add(1);
        continue;
      }
      const match = displayName.match(new RegExp(`^${escapeRegExp(baseName)}(\\d+)$`));
      if (match) {
        usedIndexes.add(Number(match[1]));
      }
    }

    // 找第一个未被占用的序号
    let index = 1;
    while (usedIndexes.has(index)) {
      index += 1;
    }
    return `${baseName}${index}`;
  };

  /**
   * 根据节点定义创建 WorkflowNode。
   *
   * @param item     - 节点定义（来自 SQLite / catalog）
   * @param position - 画布落点坐标
   */
  const createWorkflowNode = (
    item: WorkflowNodeDefinition,
    position: { x: number; y: number },
    options: AddWorkflowNodeOptions = {},
  ): WorkflowNode => {
    const id = createNodeId(item.type);
    const displayName = createUniqueDisplayName(item);
    const isLoopNode = item.type === "logic.loop";
    const isParallelNode = item.type === "logic.parallel";
    const parallelBranches = isParallelNode ? createDefaultParallelBranches() : undefined;
    return {
      id,
      type: item.type,
      name: item.type,
      displayName,
      category: item.category,
      // 深拷贝避免共享引用
      params: cloneJsonValue(item.defaultParams),
      outputs: cloneJsonValue(item.outputs),
      ui: {
        position,
        width: isLoopNode
          ? LOOP_NODE_DEFAULT_WIDTH
          : isParallelNode
            ? PARALLEL_NODE_DEFAULT_WIDTH
            : undefined,
        height: isLoopNode
          ? LOOP_NODE_DEFAULT_HEIGHT
          : isParallelNode
            ? getParallelNodeDefaultHeight(parallelBranches?.length)
            : undefined,
        parentNode: options.parentNodeId,
        parentBranch: options.parentBranchId,
        parallelBranches,
        extent: options.parentNodeId ? "parent" : undefined,
      },
    };
  };

  // ====================== 节点/边删除 ======================

  /**
   * 删除节点——同时删除关联的所有连线。
   *
   * 限制：
   * - 开始节点不可删除
   * - 删除后如果该节点是当前选中节点，则关闭配置面板
   */
  const deleteNodeById = (id: string) => {
    const nodeToDelete = nodes.value.find((node) => node.id === id);
    if (!nodeToDelete) {
      return;
    }

    if (nodeToDelete.data.workflow.type === "special.start") {
      ElMessage.warning(t("开始节点不支持删除"));
      debugLog("开始节点不支持删除", { nodeId: id });
      return;
    }

    const deleteNodeIds = collectNodeAndDescendantIds([id]);

    // 删除节点及其所有关联边；删除容器时同步删除内部节点，避免保存时留下跨边界悬空引用。
    nodes.value = nodes.value.filter((node) => !deleteNodeIds.has(node.id));
    edges.value = edges.value.filter(
      (edge) => !deleteNodeIds.has(edge.source) && !deleteNodeIds.has(edge.target),
    );

    // 如果删除的是当前选中节点，关闭配置面板
    if (selectedNodeId.value && deleteNodeIds.has(selectedNodeId.value)) {
      selectedNodeId.value = null;
      configDrawerOpen.value = false;
    }

    debugLog("节点已删除", {
      nodeId: id,
      nodeCount: nodes.value.length,
      edgeCount: edges.value.length,
    });
  };

  const collectNodeAndDescendantIds = (rootNodeIds: Iterable<string>): Set<string> => {
    const deleteNodeIds = new Set(rootNodeIds);
    let changed = true;

    while (changed) {
      changed = false;
      for (const node of nodes.value) {
        const parentNodeId = node.data.workflow.ui.parentNode;
        if (parentNodeId && deleteNodeIds.has(parentNodeId) && !deleteNodeIds.has(node.id)) {
          deleteNodeIds.add(node.id);
          changed = true;
        }
      }
    }

    return deleteNodeIds;
  };

  /** 删除单条连线 */
  const deleteEdgeById = (id: string) => {
    const edgeToDelete = edges.value.find((edge) => edge.id === id);
    if (!edgeToDelete) {
      return;
    }

    edges.value = edges.value.filter((edge) => edge.id !== id);

    debugLog("连线已删除", {
      edgeId: id,
      source: edgeToDelete.source,
      target: edgeToDelete.target,
      edgeCount: edges.value.length,
    });
  };

  const getContainerResizeBounds = (containerNodeId: string) => {
    const containerNode = nodes.value.find((node) => node.id === containerNodeId);
    const isParallelNode = containerNode?.data.workflow.type === "logic.parallel";
    const parallelBranches = containerNode ? getParallelBranches(containerNode.data.workflow) : [];
    let minWidth = isParallelNode ? PARALLEL_NODE_MIN_WIDTH : LOOP_NODE_MIN_WIDTH;
    let minHeight = isParallelNode
      ? getParallelNodeMinHeight(parallelBranches.length)
      : LOOP_NODE_MIN_HEIGHT;

    for (const node of nodes.value) {
      if (node.data.workflow.ui.parentNode !== containerNodeId) {
        continue;
      }
      // 缩小容器时保留内部节点完整可见，避免已有节点被裁到父容器外。
      const childWidth = readFiniteNumber(node.data.workflow.ui.width, 184);
      const childHeight = readFiniteNumber(node.data.workflow.ui.height, 70);
      minWidth = Math.max(minWidth, Math.round(node.position.x + childWidth + 24));
      minHeight = Math.max(minHeight, Math.round(node.position.y + childHeight + 24));
    }

    return { minWidth, minHeight };
  };

  const resizeContainerNode = (nodeId: string, width: number, height: number) => {
    const node = nodes.value.find((item) => item.id === nodeId);
    if (!node || !["logic.loop", "logic.parallel"].includes(node.data.workflow.type)) {
      return;
    }

    const { minWidth, minHeight } = getContainerResizeBounds(nodeId);
    const nextWidth = Math.max(minWidth, Math.round(width));
    const nextHeight = Math.max(minHeight, Math.round(height));
    node.data.workflow.ui.width = nextWidth;
    node.data.workflow.ui.height = nextHeight;
    node.style = {
      ...(node.style ?? {}),
      width: nextWidth,
      height: nextHeight,
    };
  };

  const createNextParallelBranch = (
    branches: WorkflowParallelBranch[],
  ): WorkflowParallelBranch => {
    const usedIds = new Set(branches.map((branch) => branch.id));
    let index = branches.length;
    let nextBranch = createParallelBranch(index);

    while (usedIds.has(nextBranch.id)) {
      index += 1;
      nextBranch = createParallelBranch(index);
    }

    return nextBranch;
  };

  const addParallelBranch = (nodeId: string) => {
    const node = nodes.value.find((item) => item.id === nodeId);
    if (!node || node.data.workflow.type !== "logic.parallel") {
      return;
    }

    const branches = getParallelBranches(node.data.workflow);
    const branchHeight = getParallelBranchHeight(node.data.workflow);
    const nextBranches = [...branches, createNextParallelBranch(branches)];
    const nextHeight = Math.max(
      getParallelNodeMinHeight(nextBranches.length),
      readFiniteNumber(node.data.workflow.ui.height, getParallelNodeDefaultHeight(branches.length)) +
        branchHeight,
    );

    node.data.workflow.ui.parallelBranches = nextBranches;
    node.data.workflow.ui.height = nextHeight;
    node.style = {
      ...(node.style ?? {}),
      width: readFiniteNumber(node.data.workflow.ui.width, PARALLEL_NODE_DEFAULT_WIDTH),
      height: nextHeight,
    };
  };

  const deleteParallelBranch = (nodeId: string, branchId: string) => {
    const node = nodes.value.find((item) => item.id === nodeId);
    if (!node || node.data.workflow.type !== "logic.parallel") {
      return;
    }

    const branches = getParallelBranches(node.data.workflow);
    if (branches.length <= PARALLEL_NODE_MIN_BRANCHES) {
      ElMessage.warning(t("并行节点至少保留两个画布"));
      return;
    }

    const deleteIndex = branches.findIndex((branch) => branch.id === branchId);
    if (deleteIndex < 0) {
      return;
    }

    const directChildIds = nodes.value
      .filter(
        (item) =>
          item.data.workflow.ui.parentNode === nodeId &&
          item.data.workflow.ui.parentBranch === branchId,
      )
      .map((item) => item.id);
    const deleteNodeIds = collectNodeAndDescendantIds(directChildIds);
    const branchHeight = getParallelBranchHeight(node.data.workflow);
    const nextBranches = branches.filter((branch) => branch.id !== branchId);
    const currentHeight = readFiniteNumber(
      node.data.workflow.ui.height,
      getParallelNodeDefaultHeight(branches.length),
    );
    const nextHeight = Math.max(
      getParallelNodeMinHeight(nextBranches.length),
      currentHeight - branchHeight,
    );

    // 删除中间分支时，下方分支的直接子节点整体上移，保持节点仍落在原分支画布内。
    for (const child of nodes.value) {
      if (deleteNodeIds.has(child.id) || child.data.workflow.ui.parentNode !== nodeId) {
        continue;
      }
      const childBranchIndex = branches.findIndex(
        (branch) => branch.id === child.data.workflow.ui.parentBranch,
      );
      if (childBranchIndex > deleteIndex) {
        const nextY = Math.max(PARALLEL_NODE_HEADER_HEIGHT, child.position.y - branchHeight);
        child.position = { ...child.position, y: nextY };
        child.data.workflow.ui.position = { ...child.data.workflow.ui.position, y: nextY };
      }
    }

    node.data.workflow.ui.parallelBranches = nextBranches;
    node.data.workflow.ui.height = nextHeight;
    node.style = {
      ...(node.style ?? {}),
      width: readFiniteNumber(node.data.workflow.ui.width, PARALLEL_NODE_DEFAULT_WIDTH),
      height: nextHeight,
    };

    nodes.value = nodes.value.filter((item) => !deleteNodeIds.has(item.id));
    edges.value = edges.value.filter(
      (edge) => !deleteNodeIds.has(edge.source) && !deleteNodeIds.has(edge.target),
    );

    if (selectedNodeId.value && deleteNodeIds.has(selectedNodeId.value)) {
      selectedNodeId.value = nodeId;
      configDrawerOpen.value = false;
    }

    debugLog("并行分支画布已删除", {
      nodeId,
      branchId,
      branchCount: nextBranches.length,
      nodeCount: nodes.value.length,
      edgeCount: edges.value.length,
    });
  };

  const deleteConditionBranchEdges = (nodeId: string, branchId: string) => {
    const beforeCount = edges.value.length;
    edges.value = edges.value.filter(
      (edge) => !(edge.source === nodeId && edge.sourceHandle === branchId),
    );

    if (edges.value.length !== beforeCount) {
      debugLog("条件分支关联连线已删除", {
        nodeId,
        branchId,
        deletedCount: beforeCount - edges.value.length,
      });
    }
  };

  // ====================== WorkflowNode ↔ Vue Flow 转换 ======================

  /** WorkflowNode → Vue Flow 节点 */
  const toFlowNode = (workflowNode: WorkflowNode): WorkflowFlowNode => {
    const isLoopNode = workflowNode.type === "logic.loop";
    const isParallelNode = workflowNode.type === "logic.parallel";
    const isContainerNode = isLoopNode || isParallelNode;
    if (isParallelNode) {
      const branches = getParallelBranches(workflowNode);
      workflowNode.ui.parallelBranches = branches;
      workflowNode.ui.width = readFiniteNumber(workflowNode.ui.width, PARALLEL_NODE_DEFAULT_WIDTH);
      workflowNode.ui.height = readFiniteNumber(
        workflowNode.ui.height,
        getParallelNodeDefaultHeight(branches.length),
      );
    }
    const containerStyle = isLoopNode
      ? {
          width: workflowNode.ui.width ?? LOOP_NODE_DEFAULT_WIDTH,
          height: workflowNode.ui.height ?? LOOP_NODE_DEFAULT_HEIGHT,
        }
      : isParallelNode
        ? {
            width: workflowNode.ui.width ?? PARALLEL_NODE_DEFAULT_WIDTH,
            height: workflowNode.ui.height ?? getParallelNodeDefaultHeight(),
          }
        : undefined;
    const parentNode = workflowNode.ui.parentNode;
    return {
      id: workflowNode.id,
      type: "workflow",
      position: workflowNode.ui.position,
      parentNode,
      extent: workflowNode.ui.extent,
      style: containerStyle,
      zIndex: parentNode ? 2 : isContainerNode ? 0 : 1,
      data: {
        workflow: workflowNode,
        category: workflowNode.category,
        nodeId: workflowNode.id,
        displayName: workflowNode.displayName,
        nodeType: workflowNode.type,
        deletable: workflowNode.type !== "special.start",
        onDelete: deleteNodeById,
        onResizeContainerNode: resizeContainerNode,
        onAddParallelBranch: addParallelBranch,
        onDeleteParallelBranch: deleteParallelBranch,
        singleNodeDebuggable: isSingleNodeDebuggableType(workflowNode.type),
        onRunSingleNode,
        isSingleNodeRunDisabled,
        isSingleNodeDebugging,
      },
    };
  };

  /** WorkflowEdge → Vue Flow 边 */
  const toFlowEdge = (edge: WorkflowEdge): WorkflowFlowEdge => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    sourceHandle: edge.sourceHandle,
    targetHandle: edge.targetHandle,
    type: "workflow",
    animated: false,
    zIndex:
      nodes.value.find((node) => node.id === edge.source)?.data.workflow.ui.parentNode !== undefined
        ? LOOP_INTERNAL_EDGE_Z_INDEX
        : undefined,
    data: {
      edgeId: edge.id,
      onDelete: deleteEdgeById,
    },
  });

  /**
   * 从持久化的 DAG 恢复到画布。
   *
   * 通常在页面加载时调用一次，将 SQLite 中读取的 DAG JSON 转为 Vue Flow 响应式数据。
   */
  const hydrateDag = (dag: WorkflowDag) => {
    nodes.value = dag.nodes.map(toFlowNode);
    edges.value = dag.edges.map(toFlowEdge);
    selectedNodeId.value = nodes.value[0]?.id ?? null;
    configDrawerOpen.value = false;
    debugLog("DAG 已加载到画布", summarizeWorkflowDag(dag));
  };

  // ====================== DAG 序列化（Proxy 剥离） ======================

  // Vue Flow 会保存响应式节点对象；Electron IPC 无法克隆 Proxy。
  // 因此写入 SQLite 前必须把 DAG 重建成普通 JSON 兼容值。

  /**
   * 递归剥离 Vue Proxy，将响应式对象转为纯 JSON 兼容值。
   *
   * 处理规则：
   * - null / string / boolean → 直接返回
   * - number → 有限数字保留，Infinity/NaN 返回 null
   * - Array → 递归转换每个元素
   * - 对象  → 递归转换每个 value，过滤 undefined
   * - 其他  → 返回 undefined
   */
  const toPlainValue = (value: unknown): unknown => {
    if (value === null || typeof value === "string" || typeof value === "boolean") {
      return value;
    }

    if (typeof value === "number") {
      return Number.isFinite(value) ? value : null;
    }

    if (Array.isArray(value)) {
      return value.map(toPlainValue);
    }

    if (typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>)
          .map(([key, item]) => [key, toPlainValue(item)] as const)
          .filter(([, item]) => item !== undefined),
      );
    }

    return undefined;
  };

  /** 类型安全的纯对象剥离 */
  const toPlainRecord = (value: Record<string, unknown>): Record<string, unknown> =>
    toPlainValue(value) as Record<string, unknown>;

  // 这里是画布状态到持久化 DAG 的唯一边界。
  // 保持字段显式展开，避免未来新增节点字段时不小心把 Vue Proxy 带进 IPC。

  /**
   * 构建可持久化的 DAG 快照。
   *
   * 这是画布状态到持久化格式的**唯一边界**：
   * 1. 从 Vue Flow 响应式节点中提取业务数据
   * 2. 显式展开所有字段（避免不经意间把 Vue Proxy 带进 IPC）
   * 3. 动态计算节点 outputs（代码节点的输出变量按 params 实时计算）
   * 4. position 使用 Vue Flow 的最新位置（而非原始 ui.position）
   *
   * @returns 纯 JSON 兼容的 WorkflowDag
   */
  const buildDag = (): WorkflowDag => ({
    version: 1,
    nodes: nodes.value.map((node) => {
      const definition = getCatalogItem(node.data.workflow.type);
      const isLoopNode = node.data.workflow.type === "logic.loop";
      const isParallelNode = node.data.workflow.type === "logic.parallel";
      const parallelBranches = isParallelNode
        ? getParallelBranches(node.data.workflow)
        : node.data.workflow.ui.parallelBranches;
      // 动态计算节点输出变量（如代码节点依赖于 params.output_variables）
      const outputs = getPublicWorkflowNodeOutputs(node.data.workflow, definition);

      return {
        id: node.data.workflow.id,
        type: node.data.workflow.type,
        name: node.data.workflow.name,
        displayName: node.data.workflow.displayName,
        category: node.data.workflow.category,
        params: toPlainRecord(node.data.workflow.params),
        outputs: toPlainValue(outputs) as WorkflowNode["outputs"],
        ui: {
          width: isLoopNode
            ? Number(node.data.workflow.ui.width) || LOOP_NODE_DEFAULT_WIDTH
            : isParallelNode
              ? Number(node.data.workflow.ui.width) || PARALLEL_NODE_DEFAULT_WIDTH
              : node.data.workflow.ui.width,
          height: isLoopNode
            ? Number(node.data.workflow.ui.height) || LOOP_NODE_DEFAULT_HEIGHT
            : isParallelNode
              ? Number(node.data.workflow.ui.height) ||
                getParallelNodeDefaultHeight(parallelBranches?.length)
              : node.data.workflow.ui.height,
          parentNode: node.parentNode ?? node.data.workflow.ui.parentNode,
          parentBranch: node.data.workflow.ui.parentBranch,
          parallelBranches: toPlainValue(parallelBranches) as WorkflowNode["ui"]["parallelBranches"],
          extent: node.extent ?? node.data.workflow.ui.extent,
          // position 取 Vue Flow 的实际画布位置（用户可能拖拽过）
          position: {
            x: Number(node.position.x) || 0,
            y: Number(node.position.y) || 0,
          },
        },
      };
    }),
    edges: edges.value.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      sourceHandle: edge.sourceHandle ?? undefined,
      targetHandle: edge.targetHandle ?? undefined,
    })),
  });

  // ====================== 计算属性 ======================

  /** 当前 DAG 快照（响应式） */
  const currentDag = computed(() => buildDag());

  /** DAG 校验结果（实时计算） */
  const validationResult = computed(() =>
    validateWorkflowDag(currentDag.value, { nodeDefinitions: catalog.value }),
  );

  /** 仅 error 级别的问题 */
  const validationErrors = computed(() =>
    validationResult.value.issues.filter((issue) => issue.severity === "error"),
  );

  /** 当前选中的 Vue Flow 节点 */
  const selectedNode = computed(
    () => nodes.value.find((node) => node.id === selectedNodeId.value) ?? null,
  );

  /** 当前选中节点的 WorkflowNode（便于配置面板直接绑定） */
  const selectedWorkflowNode = computed(() => selectedNode.value?.data.workflow ?? null);

  /** 当前选中节点的入/出边统计 */
  const selectedNodeEdgeStats = computed(() => {
    const nodeId = selectedNodeId.value;
    if (!nodeId) {
      return { incoming: 0, outgoing: 0 };
    }

    return {
      incoming: edges.value.filter((edge) => edge.target === nodeId).length,
      outgoing: edges.value.filter((edge) => edge.source === nodeId).length,
    };
  });

  /** 当前选中节点相关的校验问题（含关联边的问题） */
  const selectedNodeIssues = computed(() => {
    const nodeId = selectedNodeId.value;
    if (!nodeId) {
      return [];
    }

    // 收集与该节点相关的所有边 ID
    const relatedEdgeIds = new Set(
      edges.value
        .filter((edge) => edge.source === nodeId || edge.target === nodeId)
        .map((edge) => edge.id),
    );

    return validationResult.value.issues.filter(
      (issue) => issue.nodeId === nodeId || Boolean(issue.edgeId && relatedEdgeIds.has(issue.edgeId)),
    );
  });

  // ====================== 交互操作 ======================

  /**
   * 从调色板拖入新节点。
   *
   * @param item     - 节点定义（拖入的节点类型）
   * @param position - 画布落点坐标
   */
  const addWorkflowNode = (
    item: WorkflowNodeDefinition,
    position: { x: number; y: number },
    options: AddWorkflowNodeOptions = {},
  ) => {
    const hasSameEndNode =
      item.type === "special.end" && nodes.value.some((node) => node.data.workflow.type === item.type);
    if (hasSameEndNode) {
      ElMessage.warning(t("工作流只能包含一个结束节点"));
      return;
    }

    const parentNode = options.parentNodeId
      ? nodes.value.find((node) => node.id === options.parentNodeId)
      : undefined;
    if (parentNode?.data.workflow.type === "logic.loop" && !isAllowedLoopChildNodeType(item.type)) {
      ElMessage.warning(t("循环内部暂只支持运动、力控、末端、代码、定时器节点"));
      return;
    }
    if (parentNode?.data.workflow.type === "logic.parallel" && !isAllowedParallelChildNodeType(item)) {
      ElMessage.warning(t("并行画布暂不支持开始、结束或嵌套并行节点"));
      return;
    }

    const workflowNode = createWorkflowNode(item, position, options);
    nodes.value = [...nodes.value, toFlowNode(workflowNode)];
    selectedNodeId.value = workflowNode.id;
    configDrawerOpen.value = false;
    debugLog("节点已添加", {
      nodeId: workflowNode.id,
      type: workflowNode.type,
      nodeCount: nodes.value.length,
    });
  };

  /**
   * 处理 Vue Flow 连接事件——创建新连线。
   *
   * 校验：
   * - source/target 不能为空
   * - 不能连接自身
   * - 同方向不能重复连线
   */
  const handleConnect = (event: unknown) => {
    const connection = event as FlowConnection;
    if (!connection.source || !connection.target || connection.source === connection.target) {
      return;
    }

    const sourceNode = nodes.value.find((node) => node.id === connection.source);
    const targetNode = nodes.value.find((node) => node.id === connection.target);
    if (!sourceNode || !targetNode) {
      return;
    }

    if (sourceNode.data.workflow.type === "special.end") {
      ElMessage.warning(t("结束节点不能有输出连线"));
      return;
    }

    if (targetNode.data.workflow.type === "special.start") {
      ElMessage.warning(t("开始节点不能有输入连线"));
      return;
    }

    const sourceParentId = sourceNode.data.workflow.ui.parentNode;
    const targetParentId = targetNode.data.workflow.ui.parentNode;
    if (sourceParentId !== targetParentId) {
      ElMessage.warning(t("容器内部节点只能连接同一容器内部节点，容器外部请连接容器节点本身"));
      return;
    }
    const parentNode = sourceParentId
      ? nodes.value.find((node) => node.id === sourceParentId)
      : undefined;
    if (
      parentNode?.data.workflow.type === "logic.parallel" &&
      sourceNode.data.workflow.ui.parentBranch !== targetNode.data.workflow.ui.parentBranch
    ) {
      ElMessage.warning(t("并行分支之间不能直接连线"));
      return;
    }

    // 检查是否已存在同一方向的连线
    const exists = edges.value.some(
      (edge) => edge.source === connection.source && edge.target === connection.target,
    );
    if (exists) {
      ElMessage.warning(t("这两个节点已经存在连线"));
      return;
    }

    const sourceHandle = connection.sourceHandle ?? "source";
    if (sourceNode.data.workflow.type === "logic.condition") {
      const branchOutgoingCount = edges.value.filter(
        (edge) => edge.source === connection.source && (edge.sourceHandle ?? "source") === sourceHandle,
      ).length;
      if (branchOutgoingCount >= 1) {
        ElMessage.warning(t("每个条件分支只能连接一个后续节点"));
        return;
      }
    } else {
      const sourceOutgoingCount = edges.value.filter((edge) => edge.source === connection.source).length;
      if (sourceOutgoingCount >= 1) {
        ElMessage.warning(t("当前版本一个节点只能连接一个后续节点"));
        return;
      }
    }

    const edgeId = `edge-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    const isInternalLoopEdge = Boolean(sourceParentId);
    edges.value = [
      ...edges.value,
      {
        id: edgeId,
        source: connection.source,
        target: connection.target,
        sourceHandle: connection.sourceHandle ?? undefined,
        targetHandle: connection.targetHandle ?? undefined,
        type: "workflow",
        animated: false,
        zIndex: isInternalLoopEdge ? LOOP_INTERNAL_EDGE_Z_INDEX : undefined,
        data: {
          edgeId,
          onDelete: deleteEdgeById,
        },
      },
    ];
    debugLog("连线已创建", {
      source: connection.source,
      target: connection.target,
      edgeCount: edges.value.length,
    });
  };

  return {
    // 状态
    nodes,
    edges,
    selectedNodeId,
    configDrawerOpen,
    // 计算属性
    currentDag,
    validationResult,
    validationErrors,
    selectedNode,
    selectedWorkflowNode,
    selectedNodeEdgeStats,
    selectedNodeIssues,
    // 方法
    hydrateDag,
    addWorkflowNode,
    deleteNodeById,
    deleteEdgeById,
    deleteConditionBranchEdges,
    handleConnect,
  };
};

/**
 * 转义正则表达式特殊字符——用于 `createUniqueDisplayName` 中的序号匹配。
 */
const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
