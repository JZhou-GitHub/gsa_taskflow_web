/**
 * 节点目录管理——从 SQLite 加载节点定义、分组展示与显示覆写。
 */

import {
  isTaskflowNodeTypeVisibleInPalette,
  type WorkflowNodeDefinition,
} from "@geniestudio/shared";
import { ElMessage } from "element-plus";
import { computed, ref } from "vue";
import { useI18n } from "@/i18n";
import { debugLog, getErrorMessage, getResultErrorMessage, ipcTimeout } from "@/utils/ipc";

/** 节点分组 key */
export type CatalogGroupKey = "flow" | "perception" | "motion" | "logic" | "inference";

/** 节点分组定义——包含分组信息和该组包含的节点类型列表 */
export type CatalogGroupDefinition = {
  /** 分组标识 */
  key: CatalogGroupKey;
  /** 分组中文标签（调色板标题） */
  label: string;
  /** 分组视觉风格：flow=流程控制色, logic=逻辑/感知色, control=运动控制色 */
  tone: "flow" | "logic" | "control";
  /** 该分组包含的节点 type 列表 */
  types: string[];
};

/** 节点显示覆写——允许独立于数据库定义自定义调色板和画布的展示文案 */
export type CatalogDisplayOverride = {
  /** 覆写显示名称 */
  label?: string;
  /** 覆写摘要描述 */
  summary?: string;
  /** 覆写图标文字（调色板卡片上的简短文字标识） */
  icon: string;
};

// 拖拽节点时写入 DataTransfer 的自定义 MIME，用于在画布 drop 时识别来源。
export const catalogDragMime = "application/x-geniestudio-node-type";

// 节点库按 MVP 工作链路展示；未列入这里的二期节点暂不显示。
/**
 * 节点分组定义——每个分组包含的节点 type 列表。
 *
 * 未列入这里的节点类型不会出现在调色板中（但已创建的节点仍可正常编辑）。
 */
const catalogGroupDefinitions: CatalogGroupDefinition[] = [
  {
    key: "flow",
    label: "流程",
    tone: "flow",
    types: ["logic.loop", "logic.parallel", "special.end"],
  },
  {
    key: "logic",
    label: "业务逻辑",
    tone: "logic",
    types: [ "logic.condition", "logic.timer", "action.script_skill"],
  },
  {
    key: "motion",
    label: "基础控制",
    tone: "control",
    types: [
      "action.motion_plan_skill",
      "action.force_control_skill",
      "action.control_end_effector_skill",
      "action.high_precision_navigation_skill",
    ],
  },
  {
    key: "inference",
    label: "模型推理",
    tone: "logic",
    types: ["action.rl_inference_skill"],
  },
  {
    key: "perception",
    label: "视觉感知",
    tone: "logic",
    types: ["action.qr_pose_skill"],
  },
];

// 部分节点在画布/侧栏需要更短的展示名或补充说明，这里集中覆写。
/**
 * 节点显示覆写表——key 为节点 type。
 *
 * 覆写项：
 * - label   → 画布节点标题和调色板卡片标题
 * - summary → 调色板卡片副标题（不设则使用数据库中的 description）
 * - icon    → 调色板卡片上的文字图标（通常取 1 个中文字）
 */
const catalogDisplayOverrides: Partial<Record<string, CatalogDisplayOverride>> = {
  "special.start": { icon: "启" },
  "special.end": { icon: "终" },
  "logic.loop": { icon: "循" },
  "logic.timer": { icon: "时" },
  "logic.parallel": { icon: "并" },
  "logic.condition": { icon: "判" },
  "action.qr_pose_skill": { label: "二维码定位", icon: "码" },
  "action.motion_plan_skill": { icon: "姿" },
  "action.force_control_skill": { icon: "力" },
  "action.control_end_effector_skill": { icon: "末" },
  "action.script_skill": { label: "代码", icon: "代" },
  "action.high_precision_navigation_skill": { icon: "导" },
  "action.rl_inference_skill": { icon: "推" },
};

// 节点库数据：catalog 加载、分组展示与显示覆写。
export const useNodeCatalog = () => {
  const { t } = useI18n();
  /** 从 SQLite 加载的完整节点定义列表 */
  const catalog = ref<WorkflowNodeDefinition[]>([]);
  /** 各分组展开/折叠状态 */
  const catalogGroupExpanded = ref<Record<CatalogGroupKey, boolean>>({
    flow: true,
    perception: true,
    motion: true,
    logic: true,
    inference: true,
  });

  /** type → definition 快速查找 Map */
  const catalogByType = computed(
    () => new Map(catalog.value.map((item) => [item.type, item])),
  );

  /** 按分组结构组织的节点目录（只包含 catalogGroupDefinitions 中列出的 type） */
  const groupedCatalog = computed(() =>
    catalogGroupDefinitions.map((group) => ({
      ...group,
      items: group.types
        .filter(isTaskflowNodeTypeVisibleInPalette)
        .map((type) => catalogByType.value.get(type))
        .filter((item): item is WorkflowNodeDefinition => Boolean(item)),
    })),
  );

  /** 按 type 查找单个节点定义 */
  const getCatalogItem = (type: string) => catalog.value.find((item) => item.type === type);

  /** 切换分组展开/折叠 */
  const toggleCatalogGroup = (groupKey: CatalogGroupKey) => {
    catalogGroupExpanded.value[groupKey] = !catalogGroupExpanded.value[groupKey];
  };

  /** 获取节点显示标签（优先覆写，其次数据库 label） */
  const getCatalogDisplayLabel = (item: WorkflowNodeDefinition) =>
    catalogDisplayOverrides[item.type]?.label ?? item.label;

  /** 获取节点摘要描述（优先覆写 summary，其次数据库 summary，再次 description） */
  const getCatalogDisplaySummary = (item: WorkflowNodeDefinition) =>
    catalogDisplayOverrides[item.type]?.summary ?? item.summary ?? item.description ?? item.type;

  /** 获取节点图标文字（优先覆写 icon，其次数据库 label 首字） */
  const getCatalogDisplayIcon = (item: WorkflowNodeDefinition) =>
    catalogDisplayOverrides[item.type]?.icon ?? item.label.slice(0, 1);

  // nodeApi 的缺失提示带额外说明，保持原文案，不走通用 ensureApi。

  /**
   * 从主进程加载节点定义。
   *
   * 加载失败时的降级策略：
   * - nodeApi 不可用 → 提示并中止（Electron 环境异常）
   * - SQLite 返回空 → 提示确认主进程已完成 seed
   * - IPC 超时/异常 → 显示错误并记录日志
   *
   * @returns 是否加载成功
   */
  const loadNodeDefinitions = async (): Promise<boolean> => {
    if (!window.nodeApi) {
      ElMessage.error(t("未检测到 nodeApi，无法读取 SQLite 节点定义"));
      debugLog("未检测到 nodeApi，节点定义加载中止");
      return false;
    }

    try {
      const result = await ipcTimeout(t("读取节点定义"), window.nodeApi.listNodeDefinitions(), 12000);

      if (!result.ok) {
        ElMessage.error(getResultErrorMessage(result));
        debugLog("节点定义读取失败", result.error);
        return false;
      }

      if (result.data.length === 0) {
        ElMessage.error(t("SQLite 节点定义为空，请确认主进程已完成 seed"));
        debugLog("SQLite 节点定义为空");
        return false;
      }

      // 节点库来自 SQLite，当前只展示 MVP 工作链路节点。
      catalog.value = result.data;
      debugLog("节点定义已从 SQLite 加载", { count: result.data.length });
      return true;
    } catch (error) {
      ElMessage.error(getErrorMessage(error, t("节点定义读取失败")));
      debugLog("节点定义读取异常", error);
      return false;
    }
  };

  return {
    catalog,
    catalogGroupExpanded,
    groupedCatalog,
    getCatalogItem,
    toggleCatalogGroup,
    getCatalogDisplayLabel,
    getCatalogDisplaySummary,
    getCatalogDisplayIcon,
    loadNodeDefinitions,
  };
};
