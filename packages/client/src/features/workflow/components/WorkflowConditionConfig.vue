<script setup lang="ts">
import "@/features/workflow/styles/components/condition-config.css";
import { Delete, Plus, Switch } from "@element-plus/icons-vue";
import {
  buildAvailableWorkflowVariables,
  conditionOperatorOptions,
  createConditionRule,
  normalizeConditionBranches,
  normalizeConditionOperator,
  normalizeWorkflowDataType,
  workflowDataTypeLabels,
  type ConditionBranch,
  type ConditionBranchLogic,
  type ConditionRule,
  type WorkflowEdge,
  type WorkflowNode,
  type WorkflowNodeDefinition,
  type WorkflowVariableReference,
} from "@geniestudio/shared";
import { computed, nextTick, watch } from "vue";
import { useI18n } from "@/i18n";

type VariableSelectOption = {
  label: string;
  value: string;
};

type VariableSelectGroup = {
  label: string;
  options: VariableSelectOption[];
};

const props = defineProps<{
  workflowNode: WorkflowNode | null;
  workflowNodes: WorkflowNode[];
  workflowEdges: WorkflowEdge[];
  getCatalogItem: (type: string) => WorkflowNodeDefinition | undefined;
}>();

const emit = defineEmits<{
  deleteBranch: [nodeId: string, branchId: string];
}>();

const { t, td } = useI18n();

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

const variableSelectGroups = computed(() => {
  const groups = new Map<string, VariableSelectGroup>();
  for (const variable of availableVariables.value) {
    const key = variable.sourceKind === "system"
      ? "system"
      : variable.sourceNodeId ?? variable.sourceName;
    const group = groups.get(key) ?? {
      label: variable.sourceKind === "system" ? t(variable.sourceName) : td(variable.sourceName),
      options: [],
    };
    group.options.push(toVariableOption(variable));
    groups.set(key, group);
  }
  return [...groups.values()];
});

const branches = computed<ConditionBranch[]>(() => {
  const value = props.workflowNode?.params.branches;
  return Array.isArray(value) ? value as ConditionBranch[] : [];
});

const syncConditionParams = (): void => {
  if (!props.workflowNode) {
    return;
  }
  props.workflowNode.params.branches = normalizeConditionBranches(
    props.workflowNode.params.branches ?? props.workflowNode.params,
  );
};

const ensureConditionParams = (): Record<string, unknown> | null => {
  if (!props.workflowNode) {
    return null;
  }

  if (!Array.isArray(props.workflowNode.params.branches)) {
    syncConditionParams();
  }
  return props.workflowNode.params;
};

const getCurrentBranches = (): ConditionBranch[] => {
  const params = ensureConditionParams();
  return Array.isArray(params?.branches) ? params.branches as ConditionBranch[] : [];
};

const replaceBranches = (nextBranches: ConditionBranch[]): void => {
  if (!props.workflowNode) {
    return;
  }
  props.workflowNode.params.branches = nextBranches;
};

const createRuntimeId = (prefix: string): string =>
  `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;

const createUiConditionRule = (operator: ConditionRule["operator"] = ""): ConditionRule => ({
  ...createConditionRule(0, createRuntimeId("condition")),
  operator,
});

const getNextBranchName = (currentBranches: ConditionBranch[]): string => {
  const usedNames = new Set(currentBranches.map((branch) => branch.name.trim()).filter(Boolean));
  let index = currentBranches.length + 1;
  while (usedNames.has(`分支${index}`)) {
    index += 1;
  }
  return `分支${index}`;
};

const addBranch = (): void => {
  const rows = getCurrentBranches();
  if (!props.workflowNode) {
    return;
  }

  replaceBranches([...rows, {
    id: createRuntimeId("branch"),
    name: getNextBranchName(rows),
    logic: "AND",
    conditions: [createUiConditionRule("eq")],
  }]);
};

const removeBranch = (branchId: string): void => {
  if (!props.workflowNode) {
    return;
  }
  const rows = getCurrentBranches();
  if (rows.length <= 1) {
    return;
  }

  replaceBranches(rows.filter((branch) => branch.id !== branchId));
  emit("deleteBranch", props.workflowNode.id, branchId);
};

const updateBranchName = (branchId: string, value: string | number): void => {
  replaceBranches(getCurrentBranches().map((branch) =>
    branch.id === branchId
      ? { ...branch, name: String(value).trim() }
      : branch,
  ));
};

const toggleBranchLogic = (branchId: string): void => {
  replaceBranches(getCurrentBranches().map((branch) =>
    branch.id === branchId
      ? { ...branch, logic: branch.logic === "AND" ? "OR" : "AND" }
      : branch,
  ));
};

const addCondition = (branchId: string): void => {
  replaceBranches(getCurrentBranches().map((branch) =>
    branch.id === branchId
      ? { ...branch, conditions: [...branch.conditions, createUiConditionRule()] }
      : branch,
  ));
};

const removeCondition = (branchId: string, conditionId: string): void => {
  replaceBranches(getCurrentBranches().map((branch) => {
    if (branch.id !== branchId || branch.conditions.length <= 1) {
      return branch;
    }
    return {
      ...branch,
      conditions: branch.conditions.filter((condition) => condition.id !== conditionId),
    };
  }));
};

const updateCondition = (
  branchId: string,
  conditionId: string,
  patch: Partial<ConditionRule>,
): void => {
  replaceBranches(getCurrentBranches().map((branch) => ({
    ...branch,
    conditions: branch.id === branchId
      ? branch.conditions.map((condition) =>
          condition.id === conditionId
            ? {
                id: condition.id,
                variable_ref: condition.variable_ref ?? "",
                operator: normalizeConditionOperator(condition.operator),
                compare_value: condition.compare_value ?? "",
                ...patch,
              }
            : condition,
        )
      : branch.conditions,
  })));
};

const closeActiveSelect = (): void => {
  void nextTick(() => {
    const element = document.activeElement;
    if (element instanceof HTMLElement) {
      element.blur();
    }
  });
};

const updateConditionVariable = (
  branchId: string,
  conditionId: string,
  value: string | number | boolean | undefined,
): void => {
  updateCondition(branchId, conditionId, {
    variable_ref: stringifySelectValue(value),
  });
  closeActiveSelect();
};

const updateConditionOperator = (
  branchId: string,
  conditionId: string,
  value: string | number | boolean | undefined,
): void => {
  updateCondition(branchId, conditionId, {
    operator: normalizeConditionOperator(value),
  });
  closeActiveSelect();
};

const updateConditionCompareValue = (
  branchId: string,
  conditionId: string,
  value: string | number | boolean | undefined,
): void => {
  updateCondition(branchId, conditionId, {
    compare_value: stringifySelectValue(value),
  });
  closeActiveSelect();
};

const stringifySelectValue = (value: string | number | boolean | undefined): string =>
  value === undefined ? "" : String(value).trim();

const getLogicLabel = (logic: ConditionBranchLogic): string =>
  logic === "OR" ? t("OR逻辑（任一满足）") : t("AND逻辑（全部满足）");

const getBranchNameInputWidth = (name: string): string => {
  const textLength = Math.max(3, name.trim().length);
  return `${Math.min(132, Math.max(50, textLength * 15 + 12))}px`;
};

const getOutputTypeLabel = (value: unknown): string => {
  const dataType = normalizeWorkflowDataType(value);
  if (dataType) {
    return t(workflowDataTypeLabels[dataType]);
  }
  return typeof value === "string" && value.trim() ? value.trim() : t("Object");
};

const toVariableOption = (variable: WorkflowVariableReference): VariableSelectOption => ({
  label: `${variable.output.name} [${getOutputTypeLabel(variable.output.type)}] ${t(variable.output.label)}`,
  value: variable.reference,
});

watch(
  () => props.workflowNode?.id,
  () => {
    syncConditionParams();
  },
  { immediate: true },
);
</script>

<template>
  <div class="workflow-condition-config">
    <div class="workflow-condition-toolbar">
      <span>{{ t("分支排序决定优先级") }}</span>
      <button
        type="button"
        class="workflow-condition-add-branch"
        @click="addBranch"
      >
        <el-icon><Plus /></el-icon>
        <span>{{ t("添加分支") }}</span>
      </button>
    </div>

    <div class="workflow-condition-branches">
      <section
        v-for="branch in branches"
        :key="branch.id"
        class="workflow-condition-branch"
      >
        <div class="workflow-condition-branch-header">
          <span class="workflow-condition-branch-grip" aria-hidden="true" />
          <div class="workflow-condition-branch-title">
            <el-input
              :model-value="branch.name"
              :aria-label="t('分支名称')"
              maxlength="24"
              class="workflow-condition-branch-name"
              :style="{ width: getBranchNameInputWidth(branch.name) }"
              @update:model-value="updateBranchName(branch.id, $event)"
            />
            <el-button
              v-if="branches.length > 1"
              text
              circle
              :icon="Delete"
              :title="t('删除分支')"
              :aria-label="t('删除分支')"
              @click="removeBranch(branch.id)"
            />
          </div>

          <button
            type="button"
            class="workflow-condition-logic-toggle"
            :title="t('切换分支逻辑')"
            :aria-label="t('切换分支逻辑')"
            @click="toggleBranchLogic(branch.id)"
          >
            <span>{{ getLogicLabel(branch.logic) }}</span>
            <el-icon><Switch /></el-icon>
          </button>
        </div>

        <div class="workflow-condition-rule-list">
          <div
            v-for="condition in branch.conditions"
            :key="condition.id"
            class="workflow-condition-rule-row"
          >
            <el-select
              :model-value="condition.variable_ref"
              :placeholder="t('节点-变量')"
              allow-create
              clearable
              default-first-option
              filterable
              @update:model-value="updateConditionVariable(branch.id, condition.id, $event)"
            >
              <el-option-group
                v-for="group in variableSelectGroups"
                :key="group.label"
                :label="group.label"
              >
                <el-option
                  v-for="option in group.options"
                  :key="option.value"
                  :label="option.label"
                  :value="option.value"
                />
              </el-option-group>
            </el-select>

            <el-select
              :model-value="condition.operator"
              :placeholder="t('请选择')"
              clearable
              @update:model-value="updateConditionOperator(branch.id, condition.id, $event)"
            >
              <el-option
                v-for="option in conditionOperatorOptions"
                :key="option.value"
                :label="t(option.label)"
                :value="option.value"
              />
            </el-select>

            <el-select
              :model-value="condition.compare_value"
              :placeholder="t('请输入或引用')"
              allow-create
              clearable
              default-first-option
              filterable
              @update:model-value="updateConditionCompareValue(branch.id, condition.id, $event)"
            >
              <el-option-group
                v-for="group in variableSelectGroups"
                :key="group.label"
                :label="group.label"
              >
                <el-option
                  v-for="option in group.options"
                  :key="option.value"
                  :label="option.label"
                  :value="option.value"
                />
              </el-option-group>
            </el-select>

            <el-button
              text
              circle
              :icon="Delete"
              :title="t('删除条件')"
              :aria-label="t('删除条件')"
              :disabled="branch.conditions.length <= 1"
              @click="removeCondition(branch.id, condition.id)"
            />
          </div>
        </div>

        <button
          type="button"
          class="workflow-condition-add-rule"
          @click="addCondition(branch.id)"
        >
          <el-icon><Plus /></el-icon>
          <span>{{ t("添加条件") }}</span>
        </button>
      </section>
    </div>
  </div>
</template>
