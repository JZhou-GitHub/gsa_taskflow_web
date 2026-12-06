<script setup lang="ts">
import "@/features/workflow/styles/components/code-config.css";
import { Delete, Plus } from "@element-plus/icons-vue";
import {
  buildAvailableWorkflowVariables,
  codeOutputVariablesToWorkflowOutputs,
  normalizeWorkflowDataType,
  workflowDataTypeLabels,
  workflowDataTypeValues,
  type CodeInputMapping,
  type CodeOutputVariable,
  type WorkflowDataType,
  type WorkflowEdge,
  type WorkflowNode,
  type WorkflowNodeDefinition,
  type WorkflowVariableReference,
} from "@geniestudio/shared";
import { computed, watch } from "vue";
import { useI18n } from "@/i18n";

type CodeScriptOption = {
  label: string;
  value: string;
};

type VariableCascaderOption = {
  label: string;
  value: string;
  children?: VariableCascaderOption[];
};

const props = defineProps<{
  workflowNode: WorkflowNode | null;
  workflowNodes: WorkflowNode[];
  workflowEdges: WorkflowEdge[];
  getCatalogItem: (type: string) => WorkflowNodeDefinition | undefined;
}>();
const { t, td } = useI18n();

const scriptOptions: CodeScriptOption[] = [
  { label: "变量回显", value: "code_echo_inputs" },
  { label: "开合度 +0.1", value: "code_opening_plus_0p1" },
  { label: "开合度 -0.1", value: "code_opening_minus_0p1" },
  { label: "末端控制", value: "code_move_end_effector" },
];

const typeOptions = computed(() => workflowDataTypeValues.map((value) => ({
  label: t(workflowDataTypeLabels[value]),
  value,
})));

const variableCascaderProps = {
  emitPath: false,
};

const currentDag = computed(() => ({
  version: 1 as const,
  nodes: props.workflowNodes,
  edges: props.workflowEdges,
}));

const availableVariables = computed(() => {
  if (!props.workflowNode) {
    return [];
  }
  const definitions = props.workflowNodes
    .map((node) => props.getCatalogItem(node.type))
    .filter((definition): definition is WorkflowNodeDefinition => Boolean(definition));
  return buildAvailableWorkflowVariables(currentDag.value, props.workflowNode.id, definitions);
});

const variableCascaderOptions = computed(() => {
  const groups = new Map<string, VariableCascaderOption>();
  for (const variable of availableVariables.value) {
    const key = variable.sourceKind === "system"
      ? "system"
      : variable.sourceNodeId ?? variable.sourceName;
    const group = groups.get(key) ?? {
      label: variable.sourceKind === "system" ? t(variable.sourceName) : td(variable.sourceName),
      value: `group:${key}`,
      children: [],
    };
    group.children?.push(toVariableOption(variable));
    groups.set(key, group);
  }
  return [...groups.values()];
});

const ensureCodeParams = (): Record<string, unknown> | null => {
  if (!props.workflowNode) {
    return null;
  }
  if (typeof props.workflowNode.params.script_id !== "string") {
    props.workflowNode.params.script_id = "code_echo_inputs";
  }
  if (!Array.isArray(props.workflowNode.params.input_mappings)) {
    props.workflowNode.params.input_mappings = [];
  }
  if (!Array.isArray(props.workflowNode.params.output_variables)) {
    props.workflowNode.params.output_variables = [];
  }
  if (typeof props.workflowNode.params.timeout !== "number") {
    props.workflowNode.params.timeout = 50;
  }
  return props.workflowNode.params;
};

const getScriptId = (): string => {
  const value = props.workflowNode?.params.script_id;
  return typeof value === "string" && value.trim() ? value : "code_echo_inputs";
};

const updateScriptId = (value: string | number | boolean): void => {
  const params = ensureCodeParams();
  if (!params) {
    return;
  }
  params.script_id = String(value);
};

const getInputMappings = (): CodeInputMapping[] => {
  const params = ensureCodeParams();
  return params?.input_mappings as CodeInputMapping[] | undefined ?? [];
};

const getOutputVariables = (): CodeOutputVariable[] => {
  const params = ensureCodeParams();
  return params?.output_variables as CodeOutputVariable[] | undefined ?? [];
};

const addInputMapping = (): void => {
  getInputMappings().push({
    name: "",
    type: "string",
    variable_ref: "",
  });
};

const updateInputMapping = (
  index: number,
  patch: Partial<CodeInputMapping>,
): void => {
  const rows = getInputMappings();
  const current = rows[index];
  if (!current) {
    return;
  }
  rows[index] = {
    name: current.name ?? "",
    type: normalizeWorkflowDataType(current.type) ?? "string",
    variable_ref: current.variable_ref ?? "",
    ...patch,
  };
};

const updateInputMappingType = (index: number, value: string | number | boolean): void => {
  updateInputMapping(index, {
    type: normalizeWorkflowDataType(value) ?? "string",
  });
};

const updateInputMappingVariable = (
  index: number,
  value: string | number | boolean | undefined,
): void => {
  updateInputMapping(index, {
    variable_ref: typeof value === "string" ? value : "",
  });
};

const removeInputMapping = (index: number): void => {
  getInputMappings().splice(index, 1);
};

const addOutputVariable = (): void => {
  getOutputVariables().push({
    name: "",
    type: "string",
  });
  syncWorkflowOutputs();
};

const updateOutputVariable = (
  index: number,
  patch: Partial<CodeOutputVariable>,
): void => {
  const rows = getOutputVariables();
  const current = rows[index];
  if (!current) {
    return;
  }
  rows[index] = {
    name: current.name ?? "",
    type: normalizeWorkflowDataType(current.type) ?? "string",
    ...patch,
  };
  syncWorkflowOutputs();
};

const updateOutputVariableType = (index: number, value: string | number | boolean): void => {
  updateOutputVariable(index, {
    type: normalizeWorkflowDataType(value) ?? "string",
  });
};

const removeOutputVariable = (index: number): void => {
  getOutputVariables().splice(index, 1);
  syncWorkflowOutputs();
};

const syncWorkflowOutputs = (): void => {
  if (!props.workflowNode) {
    return;
  }
  // 代码节点的公开变量来自用户声明的输出契约，不从运行 detail 自动扩散。
  props.workflowNode.outputs = codeOutputVariablesToWorkflowOutputs(props.workflowNode.params);
};

const getType = (value: unknown): WorkflowDataType =>
  normalizeWorkflowDataType(value) ?? "string";

const toVariableOption = (variable: WorkflowVariableReference): VariableCascaderOption => ({
  label: `${variable.output.name} [${t(workflowDataTypeLabels[getType(variable.output.type)])}] ${t(variable.output.label)}`,
  value: variable.reference,
});

watch(
  () => props.workflowNode,
  () => {
    ensureCodeParams();
    syncWorkflowOutputs();
  },
  { immediate: true },
);
</script>

<template>
  <div class="workflow-code-config">
    <label class="workflow-code-field">
      <span>
        {{ t("代码名称") }}
        <b class="workflow-code-required">*</b>
      </span>
      <el-select
        :model-value="getScriptId()"
        :placeholder="t('请选择代码')"
        @update:model-value="updateScriptId"
      >
        <el-option
          v-for="option in scriptOptions"
          :key="option.value"
          :label="t(option.label)"
          :value="option.value"
        />
      </el-select>
    </label>

    <section class="workflow-code-section">
      <h3 class="workflow-code-section-title">{{ t("输入映射") }}</h3>

      <div
        v-for="(mapping, index) in getInputMappings()"
        :key="`input-${index}`"
        class="workflow-code-row workflow-code-row--input"
      >
        <el-input
          :model-value="mapping.name"
          :placeholder="t('参数名')"
          clearable
          @update:model-value="updateInputMapping(index, { name: String($event).trim() })"
        />
        <el-select
          :model-value="getType(mapping.type)"
          :placeholder="t('请选择')"
          @update:model-value="updateInputMappingType(index, $event)"
        >
          <el-option
            v-for="option in typeOptions"
            :key="option.value"
            :label="option.label"
            :value="option.value"
          />
        </el-select>
        <el-cascader
          :model-value="mapping.variable_ref"
          :options="variableCascaderOptions"
          :props="variableCascaderProps"
          :placeholder="t('请选择节点变量')"
          clearable
          filterable
          @update:model-value="updateInputMappingVariable(index, $event)"
        />
        <el-button
          text
          circle
          :icon="Delete"
          :aria-label="t('删除输入映射')"
          @click="removeInputMapping(index)"
        />
      </div>

      <button type="button" class="workflow-code-add" @click="addInputMapping">
        <el-icon><Plus /></el-icon>
        <span>{{ t("添加映射") }}</span>
      </button>
    </section>

    <section class="workflow-code-section">
      <h3 class="workflow-code-section-title">{{ t("输出变量（节点输出契约）") }}</h3>

      <div
        v-for="(output, index) in getOutputVariables()"
        :key="`output-${index}`"
        class="workflow-code-row workflow-code-row--output"
      >
        <el-input
          :model-value="output.name"
          :placeholder="t('参数名')"
          clearable
          @update:model-value="updateOutputVariable(index, { name: String($event).trim() })"
        />
        <el-select
          :model-value="getType(output.type)"
          :placeholder="t('请选择')"
          @update:model-value="updateOutputVariableType(index, $event)"
        >
          <el-option
            v-for="option in typeOptions"
            :key="option.value"
            :label="option.label"
            :value="option.value"
          />
        </el-select>
        <el-button
          text
          circle
          :icon="Delete"
          :aria-label="t('删除输出变量')"
          @click="removeOutputVariable(index)"
        />
      </div>

      <button type="button" class="workflow-code-add" @click="addOutputVariable">
        <el-icon><Plus /></el-icon>
        <span>{{ t("添加输出变量") }}</span>
      </button>
    </section>
  </div>
</template>
