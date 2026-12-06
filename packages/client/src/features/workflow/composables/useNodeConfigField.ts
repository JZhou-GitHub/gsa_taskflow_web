import type { NodeConfigFieldDefinition, WorkflowNode } from "@geniestudio/shared";
import type { Ref } from "vue";

// 通用节点配置字段（运动节点以外的节点类型）的读写。
// 直接读写传入 workflowNode 的 params，与一期画布突变写法保持一致。
export const useNodeConfigField = (workflowNode: Ref<WorkflowNode | null>) => {
  const getEmptyValueForField = (field: NodeConfigFieldDefinition): unknown => {
    if (field.type === "number") {
      return 0;
    }
    if (field.type === "boolean") {
      return false;
    }
    return "";
  };

  const getConfigFieldValue = (field: NodeConfigFieldDefinition): unknown => {
    const node = workflowNode.value;
    if (!node) {
      return field.defaultValue ?? getEmptyValueForField(field);
    }

    return node.params[field.key] ?? field.defaultValue ?? getEmptyValueForField(field);
  };

  const getStringConfigFieldValue = (field: NodeConfigFieldDefinition): string => {
    const value = getConfigFieldValue(field);
    return typeof value === "string" ? value : String(value ?? "");
  };

  const getNumberConfigFieldValue = (field: NodeConfigFieldDefinition): number => {
    const value = getConfigFieldValue(field);
    return typeof value === "number" && Number.isFinite(value) ? value : Number(field.defaultValue ?? 0);
  };

  const getBooleanConfigFieldValue = (field: NodeConfigFieldDefinition): boolean =>
    Boolean(getConfigFieldValue(field));

  const normalizeConfigFieldValue = (
    field: NodeConfigFieldDefinition,
    value: string | number | boolean | undefined,
  ): unknown => {
    if (field.type === "number") {
      const numericValue = typeof value === "number" ? value : Number(value);
      return Number.isFinite(numericValue) ? numericValue : field.defaultValue ?? 0;
    }

    if (field.type === "boolean") {
      return Boolean(value);
    }

    return value ?? "";
  };

  const updateConfigFieldValue = (
    field: NodeConfigFieldDefinition,
    value: string | number | boolean | undefined,
  ) => {
    const node = workflowNode.value;
    if (!node) {
      return;
    }

    const normalizedValue = normalizeConfigFieldValue(field, value);
    node.params[field.key] = normalizedValue;
  };

  const getConfigFieldRows = (field: NodeConfigFieldDefinition): number =>
    field.rows ?? (field.type === "code" ? 8 : 3);

  return {
    getConfigFieldValue,
    getStringConfigFieldValue,
    getNumberConfigFieldValue,
    getBooleanConfigFieldValue,
    updateConfigFieldValue,
    getConfigFieldRows,
  };
};
