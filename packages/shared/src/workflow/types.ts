/**
 * WorkflowDag 是 SQLite、前端画布和 YAML 生成器之间的稳定存储格式。
 * UI 运行时对象进入 IPC 前必须先转换成这个普通 JSON 结构（剥离 Vue Proxy）。
 */
export interface WorkflowDag {
  /** 数据格式版本，当前固定为 1 */
  version: 1;
  /** 工作流中的所有节点 */
  nodes: WorkflowNode[];
  /** 工作流中的所有连线 */
  edges: WorkflowEdge[];
}

/**
 * 工作流节点——画布上一个可拖拽、可配置的基本单元。
 *
 * 每个节点在 DAG 中由其 `id` 唯一标识，`type` 决定它属于哪类节点定义，
 * `category` 用于快速区分特殊节点（开始/结束）、动作节点和逻辑节点。
 */
export interface WorkflowNode {
  /** 节点唯一 ID（UUID），在 DAG 内不可重复 */
  id: string;
  /** 节点类型，对应 NodeDefinition.type，如 "action.motion_plan_skill" */
  type: string;
  /** 节点原始名称（内部标识），通常与 type 一致或由系统生成 */
  name: string;
  /**
   * 节点展示名称——在画布和 YAML 中作为 taskflow nodeId 使用。
   * 不可包含 "."（会影响变量引用路径解析），同一 DAG 内不可重复。
   */
  displayName: string;
  /**
   * 节点分类：
   * - `special` — 开始/结束等特殊控制节点，YAML 中开始映射为 assign、结束映射为 end
   * - `action` — 业务动作节点（运动规划、末端控制、脚本执行），YAML 中映射为 worker 类型
   * - `logic`  — 逻辑节点（如计时器），YAML 中映射为 assign 类型
   */
  category: "special" | "action" | "logic";
  /**
   * 节点参数键值对，由 NodeConfigFieldDefinition 定义字段规则。
   * 值会在校验阶段与 configFields 的 type/required/min/max/options 比对。
   */
  params: Record<string, unknown>;
  /**
   * 节点对外暴露的输出变量列表。
   * 下游节点（如代码节点）可通过变量引用 `$.variables.{displayName}.detail.outputs.{name}` 消费这些输出。
   */
  outputs?: OutputVariable[];
  /** 画布 UI 状态（坐标、尺寸等），不参与业务逻辑，仅用于画布渲染与持久化 */
  ui: {
    position: { x: number; y: number };
    width?: number;
    height?: number;
    /** 父节点 ID，用于嵌套子流程场景（预留） */
    parentNode?: string;
    /**
     * 父容器内的分支 ID。
     * 当前仅用于并行节点的客户端布局，执行协议接入前不参与 YAML 语义。
     */
    parentBranch?: string;
    /**
     * 并行节点的分支画布列表。
     * 这是纯 UI 结构，用来稳定保存“第几个并行画布”和内部节点归属。
     */
    parallelBranches?: WorkflowParallelBranch[];
    /** 约束范围，如 "parent" 表示限制在父节点区域内（预留） */
    extent?: "parent";
  };
}

/** 并行节点里的一个子画布分支 */
export interface WorkflowParallelBranch {
  /** 分支唯一 ID，仅在所属并行节点内要求唯一 */
  id: string;
  /** 分支展示名，当前 UI 不强制展示，预留给后续条件/并行配置面板 */
  label?: string;
}

/**
 * 工作流连线——表示节点间的执行流转关系。
 *
 * 连线方向从 source → target，outcome 固定为 "success"（当前非条件/并行节点仅支持单出口）。
 * 同一对 source/target 之间只允许有一条连线。
 */
export interface WorkflowEdge {
  /** 连线唯一 ID */
  id: string;
  /** 源节点 ID */
  source: string;
  /** 目标节点 ID */
  target: string;
  /** 源节点连接桩标识（预留） */
  sourceHandle?: string;
  /** 目标节点连接桩标识（预留） */
  targetHandle?: string;
}

/**
 * 输出变量——节点对外暴露的一个数据项。
 *
 * 下游节点（如代码节点、末端控制节点）可通过
 * `$.variables.{nodeDisplayName}.detail.outputs.{name}` 引用这些变量。
 */
export interface OutputVariable {
  /** 变量名，不可包含 "." */
  name: string;
  /** 变量数据类型，用于上下游类型匹配校验 */
  type:
    | "pose"
    | "integer"
    | "number"
    | "string"
    | "boolean"
    | "time"
    | "array"
    | "object"
    | "image"
    | "pointcloud";
  /** 变量中文标签，用于 UI 展示 */
  label: string;
  /** 变量用途描述 */
  description?: string;
}

/**
 * 配置字段的控件类型。
 * - `text` / `textarea` / `code` — 文本输入类
 * - `number` — 数值输入（支持 min/max/step）
 * - `select` — 下拉选择（需配合 options）
 * - `boolean` — 开关
 */
export type NodeConfigFieldType =
  | "text"
  | "textarea"
  | "code"
  | "number"
  | "select"
  | "boolean";

/** 下拉选项 */
export interface NodeConfigFieldOption {
  /** 选项展示文本 */
  label: string;
  /** 选项实际值 */
  value: string | number | boolean;
}

/**
 * 节点配置字段定义——描述节点参数表单中一个字段的元信息。
 *
 * 这些定义来自 SQLite node_definitions 表的 configFields 列，
 * 在前端驱动动态表单渲染，在后端驱动参数校验。
 */
export interface NodeConfigFieldDefinition {
  /** 字段键名，对应 WorkflowNode.params 中的 key */
  key: string;
  /** 字段中文标签 */
  label: string;
  /** 控件类型 */
  type: NodeConfigFieldType;
  /** 字段用途提示 */
  description?: string;
  /** 输入框占位文本 */
  placeholder?: string;
  /** 是否必填 */
  required?: boolean;
  /** 默认值 */
  defaultValue?: unknown;
  /** select 类型的选项列表 */
  options?: NodeConfigFieldOption[];
  /** number 类型的最小值 */
  min?: number;
  /** number 类型的最大值 */
  max?: number;
  /** number 类型的步长 */
  step?: number;
  /** textarea 类型的行数 */
  rows?: number;
  /** 数值单位（如 "秒"、"mm"），UI 展示用 */
  unit?: string;
}

/** 校验问题严重级别 */
export type DagValidationIssueSeverity = "error" | "warning";

/**
 * DAG 校验问题——校验过程中发现的单个问题。
 *
 * `severity: "error"` 的问题会阻止 YAML 生成和保存；
 * `severity: "warning"` 仅做提示，不阻断流程。
 */
export interface DagValidationIssue {
  /** 严重级别 */
  severity: DagValidationIssueSeverity;
  /** 问题代码，如 "CYCLE_DETECTED"、"MISSING_REQUIRED_PARAM"，便于前端做国际化映射 */
  code: string;
  /** 面向用户的问题描述 */
  message: string;
  /** 关联的节点 ID */
  nodeId?: string;
  /** 关联的连线 ID */
  edgeId?: string;
}

/**
 * DAG 校验结果——validateWorkflowDag() 的返回值。
 * 除 valid 和 issues 外，同时返回拓扑排序结果，供 YAML 生成器直接复用，避免重复计算。
 */
export interface DagValidationResult {
  /** 是否通过校验（无 error 级别问题即为 valid） */
  valid: boolean;
  /** 校验问题列表 */
  issues: DagValidationIssue[];
  /** 拓扑排序后的节点 ID 序列 */
  topoNodeIds: string[];
  /** 拓扑分层结构，levels[0] 是入度为 0 的起始层 */
  levels: string[][];
}

/** validateWorkflowDag() 的可选参数 */
export interface DagValidationOptions {
  /**
   * 节点定义列表——用于校验节点参数是否合法。
   * 不传则跳过未知类型检查，便于空库或迁移阶段仍能打开旧 DAG。
   */
  nodeDefinitions?: WorkflowNodeDefinition[];
}

/** generateTaskflowYaml() 的可选参数 */
export interface GenerateTaskflowYamlOptions {
  /** 工作流名称 */
  name?: string;
  /** 执行 ID，写入 YAML 的 app_execution_id 字段 */
  executionId?: string;
  /** 生成时间戳 */
  generatedAt?: string;
  /** 节点定义列表——用于 YAML 生成前的 DAG 校验 */
  nodeDefinitions?: WorkflowNodeDefinition[];
}

/** 工作流调试摘要——快速查看 DAG 的关键统计信息 */
export interface WorkflowDagDebugSummary {
  nodeCount: number;
  edgeCount: number;
  startNodeIds: string[];
  endNodeIds: string[];
  actionNodeCount: number;
  validationErrorCount: number;
  validationWarningCount: number;
  topoNodeIds: string[];
}

/**
 * 节点定义——节点类型的完整元信息，存储在 SQLite node_definitions 表中。
 *
 * 这是数据库中的原始结构；WorkflowNodeDefinition 是运行时增强版本，
 * 额外提供了 defaultParams、configFields 和 outputs。
 */
export interface NodeDefinition {
  /** 节点类型标识，如 "action.motion_plan_skill" */
  type: string;
  /** 节点分类 */
  category: "special" | "action" | "logic";
  /** 节点中文标签 */
  label: string;
  /** 节点功能描述 */
  description: string;
  /** 节点摘要（简短说明，用于调色板卡片） */
  summary?: string;
  /** 节点图标标识 */
  icon?: string;
  /** 配置 schema（JSON Schema 格式，预留） */
  configSchema: Record<string, unknown>;
  /** 输出 schema（JSON Schema 格式，预留） */
  outputSchema: Record<string, unknown>;
  /** 运行器类型：yaml | mqtt | internal */
  runnerType: "yaml" | "mqtt" | "internal";
  /** YAML 映射配置（预留） */
  yamlMapping?: Record<string, unknown>;
}

/**
 * 运行时节点定义——NodeDefinition 的增强版本，额外提供表单渲染和校验所需信息。
 *
 * 由 nodeDefinitionRepository 在加载时从 NodeDefinition 扩展而来，
 * configFields 驱动工作流配置面板的动态表单渲染。
 */
export interface WorkflowNodeDefinition extends NodeDefinition {
  /** 必填——节点摘要 */
  summary: string;
  /** 节点默认参数，创建新节点时预填充到 params */
  defaultParams: Record<string, unknown>;
  /** 配置字段定义列表——驱动动态表单渲染 + 参数校验 */
  configFields: NodeConfigFieldDefinition[];
  /** 节点对外暴露的输出变量列表 */
  outputs: OutputVariable[];
}
