import type { WorkflowDag, WorkflowNode } from "./types.js";
import {
  SINGLE_NODE_DEBUG_TASKFLOW_NODE_TYPES,
  isTaskflowNodeTypeSingleNodeDebuggable,
} from "./capabilities.js";

export const SINGLE_NODE_DEBUG_NODE_TYPES = [...SINGLE_NODE_DEBUG_TASKFLOW_NODE_TYPES];

const workflowVariableReferencePrefix = "$.variables.";

/**
 * 单节点调测只开放已接入 Taskflow 安全门或只读边界的节点。
 * 力控、代码和逻辑节点暂不从画布播放按钮进入，避免绕开上游依赖或未验证真机边界。
 */
export const isSingleNodeDebuggableType = (nodeType: string): boolean =>
  isTaskflowNodeTypeSingleNodeDebuggable(nodeType);

/**
 * 检查节点参数中是否引用了上游变量。
 * 单节点调测不会执行上游节点，因此发现 `$.variables.` 时直接拒绝下发。
 */
export const containsWorkflowVariableReference = (value: unknown): boolean => {
  const visited = new WeakSet<object>();

  const visit = (item: unknown): boolean => {
    if (typeof item === "string") {
      return item.includes(workflowVariableReferencePrefix);
    }
    if (!item || typeof item !== "object") {
      return false;
    }
    if (visited.has(item)) {
      return false;
    }
    visited.add(item);

    if (Array.isArray(item)) {
      return item.some(visit);
    }

    return Object.values(item as Record<string, unknown>).some(visit);
  };

  return visit(value);
};

/**
 * 构造单节点调测 DAG。
 *
 * 目标节点保留原 id/displayName/params，这样 executor 状态回传能继续映射到画布节点；
 * 仅去掉父容器约束，把它放进临时的顶层线性流程中。
 */
export const buildSingleNodeDebugDag = (dag: WorkflowDag, nodeId: string): WorkflowDag => {
  const targetNode = dag.nodes.find((node) => node.id === nodeId);
  if (!targetNode) {
    throw new Error("单节点调测目标节点不存在");
  }
  if (!isSingleNodeDebuggableType(targetNode.type)) {
    throw new Error("当前节点类型暂不支持单节点调测");
  }
  if (containsWorkflowVariableReference(targetNode.params)) {
    throw new Error("单节点调测不支持上游变量引用，请运行完整流程");
  }

  const targetCopy = cloneWorkflowNode(targetNode);
  targetCopy.ui = {
    ...targetCopy.ui,
    parentNode: undefined,
    extent: undefined,
  };

  const startNode = createDebugSpecialNode({
    id: "__single_node_debug_start__",
    displayName: createUniqueDisplayName(targetCopy.displayName, "单节点调测开始"),
    type: "special.start",
    params: { runMode: "live" },
    position: {
      x: targetCopy.ui.position.x - 220,
      y: targetCopy.ui.position.y,
    },
  });
  const endNode = createDebugSpecialNode({
    id: "__single_node_debug_end__",
    displayName: createUniqueDisplayName(targetCopy.displayName, "单节点调测结束"),
    type: "special.end",
    params: { resultStatus: "success" },
    position: {
      x: targetCopy.ui.position.x + 220,
      y: targetCopy.ui.position.y,
    },
  });

  return {
    version: 1,
    nodes: [startNode, targetCopy, endNode],
    edges: [
      {
        id: "__single_node_debug_edge_start__",
        source: startNode.id,
        target: targetCopy.id,
      },
      {
        id: "__single_node_debug_edge_end__",
        source: targetCopy.id,
        target: endNode.id,
      },
    ],
  };
};

const cloneWorkflowNode = (node: WorkflowNode): WorkflowNode =>
  JSON.parse(JSON.stringify(node)) as WorkflowNode;

const createUniqueDisplayName = (targetDisplayName: string, baseName: string): string =>
  targetDisplayName === baseName ? `${baseName}节点` : baseName;

const createDebugSpecialNode = (input: {
  id: string;
  displayName: string;
  type: "special.start" | "special.end";
  params: Record<string, unknown>;
  position: { x: number; y: number };
}): WorkflowNode => ({
  id: input.id,
  type: input.type,
  name: input.type,
  displayName: input.displayName,
  category: "special",
  params: input.params,
  outputs: [],
  ui: {
    position: input.position,
  },
});
