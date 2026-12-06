import type { OutputVariable } from "./types.js";

export type ConditionBranchLogic = "AND" | "OR";

export type ConditionOperator = "eq" | "ne" | "gte" | "lte" | "gt" | "lt";

export interface ConditionOperatorOption {
  value: ConditionOperator;
  label: string;
  symbol: string;
}

export interface ConditionRule {
  id: string;
  variable_ref: string;
  operator: ConditionOperator | "";
  compare_value: string;
}

export interface ConditionBranch {
  id: string;
  name: string;
  logic: ConditionBranchLogic;
  conditions: ConditionRule[];
}

export const CONDITION_MIN_BRANCHES = 1;

export const conditionOperatorOptions: readonly ConditionOperatorOption[] = [
  { value: "eq", label: "等于(=)", symbol: "=" },
  { value: "ne", label: "不等于(≠)", symbol: "≠" },
  { value: "gte", label: "大于等于(≥)", symbol: "≥" },
  { value: "lte", label: "小于等于(≤)", symbol: "≤" },
  { value: "gt", label: "大于(>)", symbol: ">" },
  { value: "lt", label: "小于(<)", symbol: "<" },
];

const conditionOperatorValues = new Set<ConditionOperator>(
  conditionOperatorOptions.map((option) => option.value),
);

export const conditionPublicOutputs: OutputVariable[] = [
  { name: "matched", type: "boolean", label: "条件是否命中" },
  { name: "matched_branch", type: "string", label: "命中分支" },
];

export const createConditionRule = (index = 0, id = `condition-${index + 1}`): ConditionRule => ({
  id,
  variable_ref: "",
  operator: "",
  compare_value: "",
});

export const createConditionBranch = (
  index = 0,
  id = `branch-${index + 1}`,
): ConditionBranch => ({
  id,
  name: `分支${index + 1}`,
  logic: "AND",
  conditions: [createConditionRule(0)],
});

export const normalizeConditionBranches = (value: unknown): ConditionBranch[] => {
  const rawBranches = Array.isArray(value)
    ? value
    : isRecord(value) && Array.isArray(value.branches)
      ? value.branches
      : [];
  const usedBranchIds = new Set<string>();
  const normalized = rawBranches
    .filter(isRecord)
    .map((branch, index) => {
      const id = makeUniqueId(readString(branch.id) || `branch-${index + 1}`, usedBranchIds);
      const conditions = normalizeConditionRules(branch.conditions);
      return {
        id,
        name: readString(branch.name ?? branch.label) || `分支${index + 1}`,
        logic: normalizeConditionBranchLogic(branch.logic),
        conditions: Array.isArray(branch.conditions) ? conditions : [createConditionRule(0)],
      };
    });

  while (normalized.length < CONDITION_MIN_BRANCHES) {
    normalized.push(createConditionBranch(normalized.length));
  }

  return normalized;
};

export const normalizeConditionOperator = (value: unknown): ConditionOperator | "" => {
  const rawValue = readString(value);
  if (conditionOperatorValues.has(rawValue as ConditionOperator)) {
    return rawValue as ConditionOperator;
  }

  const option = conditionOperatorOptions.find(
    (item) => item.label === rawValue || item.symbol === rawValue,
  );
  return option?.value ?? "";
};

export const normalizeConditionBranchLogic = (value: unknown): ConditionBranchLogic => {
  const rawValue = readString(value).toUpperCase();
  return rawValue === "OR" ? "OR" : "AND";
};

const normalizeConditionRules = (value: unknown): ConditionRule[] => {
  if (!Array.isArray(value)) {
    return [];
  }

  const usedRuleIds = new Set<string>();
  return value.filter(isRecord).map((rule, index) => ({
    id: makeUniqueId(readString(rule.id) || `condition-${index + 1}`, usedRuleIds),
    variable_ref: readString(rule.variable_ref ?? rule.variableRef ?? rule.node_variable ?? rule.variable),
    operator: normalizeConditionOperator(rule.operator ?? rule.logic_type ?? rule.logicType),
    compare_value: readString(
      rule.compare_value ??
        rule.compareValue ??
        rule.output_ref ??
        rule.outputRef ??
        rule.value_ref ??
        rule.valueRef ??
        rule.value,
    ),
  }));
};

const makeUniqueId = (id: string, usedIds: Set<string>): string => {
  let nextId = id;
  let suffix = 2;
  while (usedIds.has(nextId)) {
    nextId = `${id}-${suffix}`;
    suffix += 1;
  }
  usedIds.add(nextId);
  return nextId;
};

const readString = (value: unknown): string => {
  if (typeof value === "string") {
    return value.trim();
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return "";
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
