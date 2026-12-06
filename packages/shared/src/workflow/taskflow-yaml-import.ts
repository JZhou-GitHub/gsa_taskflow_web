import type {
  OutputVariable,
  WorkflowDag,
  WorkflowEdge,
  WorkflowNode,
} from "./types.js";

type ImportedYamlValue =
  | string
  | number
  | boolean
  | null
  | ImportedYamlValue[]
  | { [key: string]: ImportedYamlValue };

type ImportedYamlObject = { [key: string]: ImportedYamlValue };

interface ParsedYamlLine {
  indent: number;
  text: string;
  lineNumber: number;
}

interface ParseResult<T> {
  value: T;
  nextIndex: number;
}

export interface TaskflowYamlImportResult {
  dag: WorkflowDag;
  appExecutionId: string;
  startNode: string;
  importedNodeCount: number;
  importedTransitionCount: number;
}

const motionBodyParts = ["left_arm", "right_arm", "waist"] as const;
type MotionBodyPart = (typeof motionBodyParts)[number];

const defaultMotionActionData: Record<MotionBodyPart, number[]> = {
  left_arm: [0, 0, 0, 0, 0, 0, 0],
  right_arm: [0, 0, 0, 0, 0, 0, 0],
  waist: [0, 0, 0, 0, 0],
};

const specialStartOutputs: OutputVariable[] = [
  { name: "start_time", type: "string", label: "启动时间" },
  { name: "input", type: "object", label: "启动输入" },
];

const specialEndOutputs: OutputVariable[] = [
  { name: "end_time", type: "string", label: "结束时间" },
  { name: "summary", type: "object", label: "结果摘要" },
];

const timerOutputs: OutputVariable[] = [
  { name: "duration", type: "number", label: "等待时长" },
  { name: "elapsed_seconds", type: "number", label: "实际等待秒数" },
];

const loopOutputs: OutputVariable[] = [
  { name: "contract_version", type: "integer", label: "循环变量契约版本" },
  { name: "loop_mode", type: "string", label: "循环模式" },
  { name: "iteration_max", type: "integer", label: "循环次数" },
  { name: "completed_iterations", type: "integer", label: "已完成循环次数" },
  { name: "iteration_results", type: "array", label: "循环迭代结果" },
  { name: "iterations", type: "array", label: "循环迭代详情" },
  { name: "last_iteration", type: "object", label: "最后一次迭代详情" },
];

const endEffectorOutputs: OutputVariable[] = [
  { name: "actual_openness", type: "array", label: "末端实际开合度" },
  { name: "target_end", type: "string", label: "目标末端" },
  { name: "end_effector_type", type: "string", label: "末端型号" },
];

export const parseTaskflowYamlToWorkflowDag = (payload: string): TaskflowYamlImportResult => {
  const root = expectObject(parseMinimalYaml(payload), "root");
  const startNode = readRequiredString(root, "start_node", "root.start_node");
  const appExecutionId = readRequiredString(
    root,
    "app_execution_id",
    "root.app_execution_id",
  );
  const taskflowNodes = readObjectArray(root.nodes, "root.nodes");
  const taskflowTransitions = readObjectArray(root.transitions, "root.transitions");
  if (taskflowNodes.length === 0) {
    throw new Error("root.nodes 必须至少包含一个节点");
  }

  const originalNodeIds = taskflowNodes.map((node, index) =>
    readRequiredString(node, "id", `root.nodes[${index}].id`),
  );
  if (!originalNodeIds.includes(startNode)) {
    throw new Error(`start_node 不存在于 nodes: ${startNode}`);
  }
  const displayNameByOriginalId = buildDisplayNameMap(originalNodeIds);
  const internalIdByOriginalId = buildInternalNodeIdMap(taskflowNodes, displayNameByOriginalId);
  const childParentByOriginalId = buildLoopChildParentMap(
    taskflowNodes,
    internalIdByOriginalId,
  );
  const childOrderByOriginalId = buildChildOrderMap(taskflowNodes, childParentByOriginalId);
  const outgoingCountByOriginalId = buildOutgoingCount(taskflowTransitions);
  const topLevelOrder = buildTopLevelOrder(taskflowNodes, childParentByOriginalId);

  const nodes = taskflowNodes.map((taskflowNode, index) =>
    toWorkflowNode({
      taskflowNode,
      index,
      startNode,
      displayNameByOriginalId,
      internalIdByOriginalId,
      childParentByOriginalId,
      childOrderByOriginalId,
      outgoingCountByOriginalId,
      topLevelOrder,
    }),
  );
  const edges = taskflowTransitions.map((transition, index) =>
    toWorkflowEdge(transition, index, internalIdByOriginalId),
  );

  return {
    dag: {
      version: 1,
      nodes,
      edges,
    },
    appExecutionId,
    startNode,
    importedNodeCount: nodes.length,
    importedTransitionCount: edges.length,
  };
};

const parseMinimalYaml = (payload: string): ImportedYamlValue => {
  const lines = normalizeYamlLines(payload);
  if (lines.length === 0) {
    throw new Error("YAML 内容为空");
  }

  const result = parseBlock(lines, 0, lines[0].indent);
  if (result.nextIndex < lines.length) {
    const line = lines[result.nextIndex];
    throw new Error(`YAML 第 ${line.lineNumber} 行存在无法归属的内容`);
  }
  return result.value;
};

const normalizeYamlLines = (payload: string): ParsedYamlLine[] => {
  const result: ParsedYamlLine[] = [];
  for (const [index, rawLine] of payload.replace(/\r/g, "").split("\n").entries()) {
    if (rawLine.trim() === "" || rawLine.trimStart().startsWith("#")) {
      continue;
    }
    if (rawLine.includes("\t")) {
      throw new Error(`YAML 第 ${index + 1} 行不能使用 Tab 缩进`);
    }

    const indent = rawLine.length - rawLine.trimStart().length;
    let text = stripYamlComment(rawLine.slice(indent).trimEnd()).trimEnd();
    if (result.length === 0) {
      const startNodeIndex = text.indexOf("start_node:");
      if (startNodeIndex > 0) {
        // 兼容 mosquitto_sub -v 抓到的 "topic start_node: ..." 文本。
        text = text.slice(startNodeIndex);
      }
    }
    if (!text) {
      continue;
    }
    result.push({ indent, text, lineNumber: index + 1 });
  }
  return result;
};

const parseBlock = (
  lines: ParsedYamlLine[],
  index: number,
  indent: number,
): ParseResult<ImportedYamlValue> => {
  const line = lines[index];
  if (!line) {
    throw new Error("YAML 结构不完整");
  }
  if (line.indent < indent) {
    throw new Error(`YAML 第 ${line.lineNumber} 行缩进不足`);
  }
  if (line.text.startsWith("- ")) {
    return parseSequence(lines, index, line.indent);
  }
  if (isStandaloneInlineValue(line.text)) {
    return { value: parseScalar(line.text), nextIndex: index + 1 };
  }
  return parseMapping(lines, index, line.indent);
};

const parseSequence = (
  lines: ParsedYamlLine[],
  index: number,
  indent: number,
): ParseResult<ImportedYamlValue[]> => {
  const items: ImportedYamlValue[] = [];
  let cursor = index;

  while (cursor < lines.length) {
    const line = lines[cursor];
    if (line.indent < indent) {
      break;
    }
    if (line.indent > indent) {
      throw new Error(`YAML 第 ${line.lineNumber} 行缩进过深`);
    }
    if (!line.text.startsWith("- ")) {
      break;
    }

    const itemText = line.text.slice(2).trim();
    if (!itemText) {
      const nextLine = lines[cursor + 1];
      if (!nextLine || nextLine.indent <= indent) {
        items.push(null);
        cursor += 1;
        continue;
      }
      const parsed = parseBlock(lines, cursor + 1, nextLine.indent);
      items.push(parsed.value);
      cursor = parsed.nextIndex;
      continue;
    }

    if (isMappingEntry(itemText)) {
      const parsed = parseMapping(lines, cursor + 1, indent + 2, itemText);
      items.push(parsed.value);
      cursor = parsed.nextIndex;
      continue;
    }

    items.push(parseScalar(itemText));
    cursor += 1;
  }

  return { value: items, nextIndex: cursor };
};

const parseMapping = (
  lines: ParsedYamlLine[],
  index: number,
  indent: number,
  initialText?: string,
): ParseResult<ImportedYamlObject> => {
  const value: ImportedYamlObject = {};
  let cursor = index;

  if (initialText !== undefined) {
    cursor = parseMappingEntryInto(value, lines, index, indent, initialText, 0);
  }

  while (cursor < lines.length) {
    const line = lines[cursor];
    if (line.indent < indent) {
      break;
    }
    if (line.indent > indent) {
      throw new Error(`YAML 第 ${line.lineNumber} 行缩进过深`);
    }
    if (line.text.startsWith("- ")) {
      break;
    }
    cursor = parseMappingEntryInto(value, lines, cursor + 1, indent, line.text, line.lineNumber);
  }

  return { value, nextIndex: cursor };
};

const parseMappingEntryInto = (
  target: ImportedYamlObject,
  lines: ParsedYamlLine[],
  nextIndex: number,
  indent: number,
  text: string,
  lineNumber: number,
): number => {
  const separatorIndex = findMappingSeparator(text);
  if (separatorIndex < 0) {
    throw new Error(`YAML 第 ${lineNumber || "序列"} 行缺少 key: value 结构`);
  }

  const key = unquoteYamlKey(text.slice(0, separatorIndex).trim());
  const rawValue = text.slice(separatorIndex + 1).trim();
  if (rawValue) {
    target[key] = parseScalar(rawValue);
    return nextIndex;
  }

  const nextLine = lines[nextIndex];
  if (!nextLine || nextLine.indent <= indent) {
    target[key] = {};
    return nextIndex;
  }

  const parsed = parseBlock(lines, nextIndex, nextLine.indent);
  target[key] = parsed.value;
  return parsed.nextIndex;
};

const isStandaloneInlineValue = (text: string): boolean =>
  text === "{}" || text === "[]" || text.startsWith("[") || text.startsWith("{");

const isMappingEntry = (text: string): boolean => findMappingSeparator(text) >= 0;

const findMappingSeparator = (text: string): number => {
  let quote: "'" | "\"" | null = null;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === quote && text[index - 1] !== "\\") {
        quote = null;
      }
      continue;
    }
    if (char === "'" || char === "\"") {
      quote = char;
      continue;
    }
    if (char === ":") {
      const next = text[index + 1];
      if (next === undefined || /\s/.test(next)) {
        return index;
      }
    }
  }
  return -1;
};

const parseScalar = (rawValue: string): ImportedYamlValue => {
  const value = rawValue.trim();
  if (value === "{}") {
    return {};
  }
  if (value === "[]") {
    return [];
  }
  if (value === "null" || value === "~") {
    return null;
  }
  if (value === "true") {
    return true;
  }
  if (value === "false") {
    return false;
  }
  if (numberPattern.test(value)) {
    return Number(value);
  }
  if (value.startsWith("\"") && value.endsWith("\"")) {
    try {
      return JSON.parse(value) as string;
    } catch {
      return value.slice(1, -1);
    }
  }
  if (value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replace(/''/g, "'");
  }
  if (value.startsWith("[") && value.endsWith("]")) {
    return parseInlineArray(value);
  }
  if (value.startsWith("{") && value.endsWith("}")) {
    return parseInlineObject(value);
  }
  return value;
};

const parseInlineArray = (value: string): ImportedYamlValue[] => {
  const content = value.slice(1, -1).trim();
  if (!content) {
    return [];
  }
  return splitInlineItems(content).map(parseScalar);
};

const parseInlineObject = (value: string): ImportedYamlObject => {
  const content = value.slice(1, -1).trim();
  if (!content) {
    return {};
  }

  const result: ImportedYamlObject = {};
  for (const item of splitInlineItems(content)) {
    const separatorIndex = findMappingSeparator(item);
    if (separatorIndex < 0) {
      throw new Error(`内联对象字段缺少冒号: ${item}`);
    }
    result[unquoteYamlKey(item.slice(0, separatorIndex).trim())] = parseScalar(
      item.slice(separatorIndex + 1).trim(),
    );
  }
  return result;
};

const splitInlineItems = (content: string): string[] => {
  const items: string[] = [];
  let quote: "'" | "\"" | null = null;
  let depth = 0;
  let start = 0;

  for (let index = 0; index < content.length; index += 1) {
    const char = content[index];
    if (quote) {
      if (char === quote && content[index - 1] !== "\\") {
        quote = null;
      }
      continue;
    }
    if (char === "'" || char === "\"") {
      quote = char;
      continue;
    }
    if (char === "[" || char === "{") {
      depth += 1;
      continue;
    }
    if (char === "]" || char === "}") {
      depth -= 1;
      continue;
    }
    if (char === "," && depth === 0) {
      items.push(content.slice(start, index).trim());
      start = index + 1;
    }
  }

  items.push(content.slice(start).trim());
  return items.filter(Boolean);
};

const stripYamlComment = (text: string): string => {
  let quote: "'" | "\"" | null = null;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === quote && text[index - 1] !== "\\") {
        quote = null;
      }
      continue;
    }
    if (char === "'" || char === "\"") {
      quote = char;
      continue;
    }
    if (char === "#" && (index === 0 || /\s/.test(text[index - 1] ?? ""))) {
      return text.slice(0, index).trimEnd();
    }
  }
  return text;
};

const unquoteYamlKey = (value: string): string => {
  if (
    (value.startsWith("\"") && value.endsWith("\"")) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    const parsed = parseScalar(value);
    return typeof parsed === "string" ? parsed : value.slice(1, -1);
  }
  return value;
};

const numberPattern = /^[+-]?(?:(?:\d+\.?\d*)|(?:\.\d+))(?:e[+-]?\d+)?$/i;

const toWorkflowNode = (input: {
  taskflowNode: ImportedYamlObject;
  index: number;
  startNode: string;
  displayNameByOriginalId: Map<string, string>;
  internalIdByOriginalId: Map<string, string>;
  childParentByOriginalId: Map<string, string>;
  childOrderByOriginalId: Map<string, number>;
  outgoingCountByOriginalId: Map<string, number>;
  topLevelOrder: string[];
}): WorkflowNode => {
  const originalId = readRequiredString(
    input.taskflowNode,
    "id",
    `root.nodes[${input.index}].id`,
  );
  const nodeType = readRequiredString(
    input.taskflowNode,
    "type",
    `root.nodes[${input.index}].type`,
  );
  const id = expectMappedValue(input.internalIdByOriginalId, originalId);
  const displayName = expectMappedValue(input.displayNameByOriginalId, originalId);
  const parentNode = input.childParentByOriginalId.get(originalId);
  const position = calculateNodePosition(
    originalId,
    input.topLevelOrder,
    parentNode,
    input.childOrderByOriginalId,
  );

  if (nodeType === "assign") {
    if (originalId === input.startNode) {
      return buildWorkflowNode({
        id,
        type: "special.start",
        name: "special.start",
        displayName,
        category: "special",
        params: { runMode: "live" },
        outputs: specialStartOutputs,
        position,
        parentNode,
      });
    }

    if ((input.outgoingCountByOriginalId.get(originalId) ?? 0) === 0 || displayName.includes("结束")) {
      return buildWorkflowNode({
        id,
        type: "special.end",
        name: "special.end",
        displayName,
        category: "special",
        params: { resultStatus: "success" },
        outputs: specialEndOutputs,
        position,
        parentNode,
      });
    }

    return buildWorkflowNode({
      id,
      type: "logic.assign",
      name: "logic.assign",
      displayName,
      category: "logic",
      params: asRecord(input.taskflowNode.assignments) ?? {},
      outputs: [],
      position,
      parentNode,
    });
  }

  if (nodeType === "end") {
    // 自研 YAML 生成器会把结束节点显式写成 type: end。导入时必须还原成
    // special.end，否则 DAG 校验会认为画布缺少结束节点。
    return buildWorkflowNode({
      id,
      type: "special.end",
      name: "special.end",
      displayName,
      category: "special",
      params: { resultStatus: "success" },
      outputs: specialEndOutputs,
      position,
      parentNode,
    });
  }

  if (nodeType === "timer") {
    return buildWorkflowNode({
      id,
      type: "logic.timer",
      name: "logic.timer",
      displayName,
      category: "logic",
      params: {
        timer_mode: readOptionalString(input.taskflowNode.timer_mode, "rel"),
        duration: readOptionalNumber(input.taskflowNode.duration, 0),
      },
      outputs: timerOutputs,
      position,
      parentNode,
    });
  }

  if (nodeType === "loop") {
    const children = readStringArray(input.taskflowNode.children, []);
    return buildWorkflowNode({
      id,
      type: "logic.loop",
      name: "logic.loop",
      displayName,
      category: "logic",
      params: {
        loop_mode: readOptionalString(input.taskflowNode.loop_mode, "count"),
        iteration_max: readOptionalNumber(input.taskflowNode.iteration_max, 3),
      },
      outputs: loopOutputs,
      position,
      width: Math.max(360, children.length * 220 + 80),
      height: 240,
      parentNode,
    });
  }

  if (nodeType === "worker") {
    const skillName = readRequiredString(
      input.taskflowNode,
      "skill_name",
      `root.nodes[${input.index}].skill_name`,
    );
    const paramsTemplate = asRecord(input.taskflowNode.params_template) ?? {};
    const actionType = `action.${skillName}`;
    return buildWorkflowNode({
      id,
      type: actionType,
      name: actionType,
      displayName,
      category: "action",
      params: buildWorkerParams(skillName, paramsTemplate),
      outputs: buildWorkerOutputs(skillName, paramsTemplate),
      position,
      parentNode,
    });
  }

  return buildWorkflowNode({
    id,
    type: `logic.${nodeType}`,
    name: `logic.${nodeType}`,
    displayName,
    category: "logic",
    params: { ...input.taskflowNode },
    outputs: [],
    position,
    parentNode,
  });
};

const buildWorkflowNode = (input: {
  id: string;
  type: string;
  name: string;
  displayName: string;
  category: WorkflowNode["category"];
  params: Record<string, unknown>;
  outputs: OutputVariable[];
  position: { x: number; y: number };
  width?: number;
  height?: number;
  parentNode?: string;
}): WorkflowNode => ({
  id: input.id,
  type: input.type,
  name: input.name,
  displayName: input.displayName,
  category: input.category,
  params: input.params,
  outputs: input.outputs,
  ui: {
    position: input.position,
    width: input.width,
    height: input.height,
    parentNode: input.parentNode,
    extent: input.parentNode ? "parent" : undefined,
  },
});

const buildWorkerParams = (
  skillName: string,
  paramsTemplate: ImportedYamlObject,
): Record<string, unknown> => {
  if (skillName === "motion_plan_skill") {
    return buildMotionPlanParams(paramsTemplate);
  }
  if (skillName === "script_skill") {
    return {
      script_id: readOptionalString(paramsTemplate.script_id, "code_echo_inputs"),
      input_mappings: readObjectArray(paramsTemplate.input_mappings, "params_template.input_mappings"),
      output_variables: readObjectArray(
        paramsTemplate.output_variables,
        "params_template.output_variables",
      ),
      timeout: readOptionalNumber(paramsTemplate.timeout, 50),
    };
  }
  if (skillName === "control_end_effector_skill") {
    return {
      target_end: normalizeEndEffectorTarget(paramsTemplate.target_end),
      end_effector_type: readOptionalString(
        paramsTemplate.end_effector_type ?? paramsTemplate.target_type,
        "",
      ),
      opening: readOptionalNumber(paramsTemplate.opening, 0.5),
      timeout: readOptionalNumber(paramsTemplate.timeout, 20),
      post_wait_seconds: readOptionalNumber(paramsTemplate.post_wait_seconds, 1),
    };
  }
  if (skillName === "force_control_skill") {
    return {
      arm: readOptionalString(paramsTemplate.arm, "left_arm"),
      method: readOptionalString(paramsTemplate.method, "move_until_force"),
      delta_xyz: readNumberArray(paramsTemplate.delta_xyz, [0, 0, 1]),
      force_threshold: readOptionalNumber(paramsTemplate.force_threshold, 10),
      timeout_s: readOptionalNumber(paramsTemplate.timeout_s, 50),
      control_hz: readOptionalNumber(paramsTemplate.control_hz, 50),
      step: readOptionalNumber(paramsTemplate.step, 0.01),
    };
  }
  return toPlainRecord(paramsTemplate);
};

const buildMotionPlanParams = (paramsTemplate: ImportedYamlObject): Record<string, unknown> => {
  const params: Record<string, unknown> = {
    speed: readMotionUiSpeedParam(paramsTemplate.speed),
    timeout: readOptionalNumber(paramsTemplate.timeout, 50),
  };

  for (const bodyPart of motionBodyParts) {
    const target = asRecord(paramsTemplate[bodyPart]);
    params[`${bodyPart}_enabled`] = Boolean(target);
    // 腰部没有 ABS_POSE 当前值/控制接口；导入旧 YAML 时直接回到安全的关节角类型。
    params[`${bodyPart}_control_type`] =
      bodyPart === "waist" ? "ABS_JOINT" : readOptionalString(target?.control_type, "ABS_JOINT");
    params[`${bodyPart}_action_data`] = formatActionDataForMotionForm(
      target?.action_data,
      defaultMotionActionData[bodyPart],
    );
  }

  return params;
};

const readMotionUiSpeedParam = (value: ImportedYamlValue | undefined): number => {
  const number = readOptionalNumber(value, 0.05);
  if (number > 0 && number < 0.1) {
    return roundMotionUiSpeed(clampNumber(number / 0.1, 0.1, 1));
  }
  if (number === 0.1) {
    return 1;
  }
  if (number > 0.1 && number <= 1) {
    return roundMotionUiSpeed(number);
  }
  return 0.5;
};

const clampNumber = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const roundMotionUiSpeed = (value: number): number => Number(value.toFixed(3));

const buildWorkerOutputs = (
  skillName: string,
  paramsTemplate: ImportedYamlObject,
): OutputVariable[] => {
  if (skillName === "control_end_effector_skill") {
    return endEffectorOutputs;
  }
  if (skillName === "script_skill") {
    return readObjectArray(paramsTemplate.output_variables, "params_template.output_variables")
      .map((item) => {
        const name = readOptionalString(item.name, "");
        const type = readOptionalString(item.type, "object");
        if (!name) {
          return null;
        }
        return {
          name,
          type: normalizeOutputType(type),
          label: name,
        } satisfies OutputVariable;
      })
      .filter((item): item is OutputVariable => item !== null);
  }
  return [];
};

const toWorkflowEdge = (
  transition: ImportedYamlObject,
  index: number,
  internalIdByOriginalId: Map<string, string>,
): WorkflowEdge => {
  const from = readRequiredString(transition, "from", `root.transitions[${index}].from`);
  const to = readRequiredString(transition, "to", `root.transitions[${index}].to`);
  const source = expectMappedValue(internalIdByOriginalId, from);
  const target = expectMappedValue(internalIdByOriginalId, to);
  return {
    id: `edge-${index + 1}-${source}-${target}`,
    source,
    target,
  };
};

const buildDisplayNameMap = (nodeIds: string[]): Map<string, string> => {
  const result = new Map<string, string>();
  const used = new Set<string>();
  for (const [index, nodeId] of nodeIds.entries()) {
    const baseName = sanitizeDisplayName(nodeId, `节点${index + 1}`);
    const displayName = makeUniqueName(baseName, used);
    result.set(nodeId, displayName);
  }
  return result;
};

const buildInternalNodeIdMap = (
  taskflowNodes: ImportedYamlObject[],
  displayNameByOriginalId: Map<string, string>,
): Map<string, string> => {
  const result = new Map<string, string>();
  for (const [index, node] of taskflowNodes.entries()) {
    const originalId = readRequiredString(node, "id", `root.nodes[${index}].id`);
    const displayName = expectMappedValue(displayNameByOriginalId, originalId);
    result.set(originalId, `${normalizeIdPrefix(displayName)}-${index + 1}`);
  }
  return result;
};

const buildLoopChildParentMap = (
  taskflowNodes: ImportedYamlObject[],
  internalIdByOriginalId: Map<string, string>,
): Map<string, string> => {
  const result = new Map<string, string>();
  for (const [index, node] of taskflowNodes.entries()) {
    if (readOptionalString(node.type, "") !== "loop") {
      continue;
    }
    const loopOriginalId = readRequiredString(node, "id", `root.nodes[${index}].id`);
    const loopInternalId = expectMappedValue(internalIdByOriginalId, loopOriginalId);
    for (const childId of readStringArray(node.children, [])) {
      result.set(childId, loopInternalId);
    }
  }
  return result;
};

const buildOutgoingCount = (transitions: ImportedYamlObject[]): Map<string, number> => {
  const result = new Map<string, number>();
  for (const transition of transitions) {
    const from = readOptionalString(transition.from, "");
    if (from) {
      result.set(from, (result.get(from) ?? 0) + 1);
    }
  }
  return result;
};

const buildChildOrderMap = (
  taskflowNodes: ImportedYamlObject[],
  childParentByOriginalId: Map<string, string>,
): Map<string, number> => {
  const result = new Map<string, number>();
  const siblingCountByParent = new Map<string, number>();
  for (const node of taskflowNodes) {
    const originalId = readOptionalString(node.id, "");
    const parentNode = childParentByOriginalId.get(originalId);
    if (!parentNode) {
      continue;
    }
    const siblingIndex = siblingCountByParent.get(parentNode) ?? 0;
    result.set(originalId, siblingIndex);
    siblingCountByParent.set(parentNode, siblingIndex + 1);
  }
  return result;
};

const buildTopLevelOrder = (
  taskflowNodes: ImportedYamlObject[],
  childParentByOriginalId: Map<string, string>,
): string[] =>
  taskflowNodes
    .map((node) => readOptionalString(node.id, ""))
    .filter((id) => id && !childParentByOriginalId.has(id));

const calculateNodePosition = (
  originalId: string,
  topLevelOrder: string[],
  parentNode?: string,
  childOrderByOriginalId: Map<string, number> = new Map(),
): { x: number; y: number } => {
  if (!parentNode) {
    const index = Math.max(0, topLevelOrder.indexOf(originalId));
    return { x: 96 + index * 280, y: 180 };
  }

  const siblingIndex = childOrderByOriginalId.get(originalId) ?? 0;
  return { x: 40 + siblingIndex * 180, y: 96 };
};

const sanitizeDisplayName = (value: string, fallback: string): string => {
  const trimmed = value.trim().replace(/\./g, "-");
  return trimmed || fallback;
};

const makeUniqueName = (baseName: string, used: Set<string>): string => {
  if (!used.has(baseName)) {
    used.add(baseName);
    return baseName;
  }

  let suffix = 2;
  while (used.has(`${baseName}-${suffix}`)) {
    suffix += 1;
  }
  const name = `${baseName}-${suffix}`;
  used.add(name);
  return name;
};

const normalizeIdPrefix = (value: string): string => {
  const ascii = value
    .trim()
    .replace(/[^\p{L}\p{N}_-]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  return ascii || "node";
};

const formatActionDataForMotionForm = (
  value: ImportedYamlValue | undefined,
  fallback: number[],
): string => {
  if (typeof value === "string" && value.trim().startsWith("$.variables.")) {
    return value.trim();
  }
  return JSON.stringify(readNumberArray(value, fallback));
};

const normalizeEndEffectorTarget = (value: ImportedYamlValue | undefined): string => {
  const target = readOptionalString(value, "left_tool");
  return target === "right" || target === "right_end" || target === "right_tool" || target === "右末端"
    ? "right_tool"
    : "left_tool";
};

const normalizeOutputType = (value: string): OutputVariable["type"] => {
  if (
    value === "pose" ||
    value === "integer" ||
    value === "number" ||
    value === "string" ||
    value === "boolean" ||
    value === "time" ||
    value === "array" ||
    value === "object" ||
    value === "image" ||
    value === "pointcloud"
  ) {
    return value;
  }
  return "object";
};

const readRequiredString = (
  source: ImportedYamlObject,
  key: string,
  path: string,
): string => {
  const value = source[key];
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${path} 必须是非空字符串`);
  }
  return value.trim();
};

const readOptionalString = (
  value: ImportedYamlValue | undefined,
  fallback: string,
): string => (typeof value === "string" && value.trim() ? value.trim() : fallback);

const readOptionalNumber = (
  value: ImportedYamlValue | undefined,
  fallback: number,
): number => (typeof value === "number" && Number.isFinite(value) ? value : fallback);

const readNumberArray = (
  value: ImportedYamlValue | undefined,
  fallback: number[],
): number[] => {
  if (!Array.isArray(value)) {
    return [...fallback];
  }
  const numbers = value.map((item) => (typeof item === "number" ? item : Number(item)));
  return numbers.every(Number.isFinite) ? numbers : [...fallback];
};

const readStringArray = (
  value: ImportedYamlValue | undefined,
  fallback: string[],
): string[] => {
  if (!Array.isArray(value)) {
    return fallback;
  }
  const strings = value.filter(
    (item): item is string => typeof item === "string" && item.trim().length > 0,
  );
  return strings.map((item) => item.trim());
};

const readObjectArray = (
  value: ImportedYamlValue | undefined,
  path: string,
): ImportedYamlObject[] => {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new Error(`${path} 必须是数组`);
  }
  return value.map((item, index) => expectObject(item, `${path}[${index}]`));
};

const expectObject = (value: ImportedYamlValue, path: string): ImportedYamlObject => {
  const record = asRecord(value);
  if (!record) {
    throw new Error(`${path} 必须是对象`);
  }
  return record;
};

const asRecord = (value: ImportedYamlValue | undefined): ImportedYamlObject | null =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? value : null;

const toPlainRecord = (value: ImportedYamlObject): Record<string, unknown> =>
  Object.fromEntries(Object.entries(value));

const expectMappedValue = (source: Map<string, string>, key: string): string => {
  const value = source.get(key);
  if (!value) {
    throw new Error(`YAML transition 或 loop.children 引用了不存在的节点: ${key}`);
  }
  return value;
};
