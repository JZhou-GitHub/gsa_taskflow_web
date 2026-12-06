import {
  type NodeConfigFieldDefinition,
  type OutputVariable,
  type WorkflowNode,
  type WorkflowNodeDefinition,
} from "@geniestudio/shared";
import { getDatabase } from "./applicationRepository";

interface NodeDefinitionRow {
  id: string;
  type: string;
  category: WorkflowNode["category"];
  label: string;
  description: string;
  summary: string;
  icon: string | null;
  default_params: string;
  config_schema: string;
  output_schema: string;
  config_fields: string;
  output_variables: string;
  yaml_mapping: string;
  runner_type: WorkflowNodeDefinition["runnerType"];
  enabled: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

const debugLog = (message: string, details?: unknown): void => {
  if (process.env.NODE_ENV !== "production") {
    console.debug(`[节点定义仓储] ${message}`, details ?? "");
  }
};

const parseJson = <T>(value: string, fallback: T): T => {
  try {
    return JSON.parse(value) as T;
  } catch (error) {
    debugLog("JSON 解析失败，使用默认值", error);
    return fallback;
  }
};

const mapNodeDefinition = (row: NodeDefinitionRow): WorkflowNodeDefinition => ({
  type: row.type,
  category: row.category,
  label: row.label,
  description: row.description,
  summary: row.summary,
  icon: row.icon ?? undefined,
  defaultParams: parseJson<Record<string, unknown>>(row.default_params, {}),
  configSchema: parseJson<Record<string, unknown>>(row.config_schema, {}),
  outputSchema: parseJson<Record<string, unknown>>(row.output_schema, {}),
  configFields: parseJson<NodeConfigFieldDefinition[]>(row.config_fields, []),
  outputs: parseJson<OutputVariable[]>(row.output_variables, []),
  yamlMapping: parseJson<Record<string, unknown>>(row.yaml_mapping, {}),
  runnerType: row.runner_type,
});

/**
 * 运行时节点库只从 SQLite 读取。
 * seed 和后续导入流程都应先落库，再由这里返回给前端。
 */
export class NodeDefinitionRepository {
  list(): WorkflowNodeDefinition[] {
    const rows = getDatabase()
      .prepare(
        `
          SELECT id, type, category, label, description, summary, icon,
                 default_params, config_schema, output_schema, config_fields,
                 output_variables, yaml_mapping, runner_type,
                 enabled, sort_order, created_at, updated_at
          FROM node_definitions
          WHERE enabled = 1
          ORDER BY sort_order ASC, label ASC
        `,
      )
      .all() as NodeDefinitionRow[];

    debugLog("节点定义列表已读取", { count: rows.length });
    return rows.map(mapNodeDefinition);
  }
}

export const nodeDefinitionRepository = new NodeDefinitionRepository();
