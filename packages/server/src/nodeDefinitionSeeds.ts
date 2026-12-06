import type Database from "better-sqlite3";
import {
  isTaskflowNodeTypeVisibleInPalette,
  type NodeConfigFieldDefinition,
  type OutputVariable,
  type WorkflowNodeDefinition,
} from "@geniestudio/shared";

export type WorkflowNodeDefinitionSeed = WorkflowNodeDefinition & {
  enabled: boolean;
};

const fieldsToSchema = (fields: NodeConfigFieldDefinition[]): Record<string, unknown> => ({
  type: "object",
  required: fields.filter((field) => field.required).map((field) => field.key),
  properties: Object.fromEntries(
    fields.map((field) => [
      field.key,
      {
        type: field.type,
        label: field.label,
        options: field.options,
        min: field.min,
        max: field.max,
      },
    ]),
  ),
});

const outputsToSchema = (outputs: OutputVariable[]): Record<string, unknown> => ({
  type: "object",
  properties: Object.fromEntries(
    outputs.map((output) => [
      output.name,
      {
        type: output.type,
        label: output.label,
        description: output.description,
      },
    ]),
  ),
});

const defineWorkflowNode = (
  definition: Omit<WorkflowNodeDefinition, "configSchema" | "outputSchema">,
): WorkflowNodeDefinitionSeed => {
  const nodeDefinition: WorkflowNodeDefinition = {
    ...definition,
    configSchema: fieldsToSchema(definition.configFields),
    outputSchema: outputsToSchema(definition.outputs),
  };

  return {
    ...nodeDefinition,
    enabled: isTaskflowNodeTypeVisibleInPalette(definition.type),
  };
};

export const NODE_DEFINITION_SEEDS: WorkflowNodeDefinitionSeed[] = [
  defineWorkflowNode({
    type: "special.start",
    category: "special",
    label: "开始",
    description: "工作流入口，负责声明运行模式和启动参数。",
    summary: "工作流入口",
    runnerType: "internal",
    defaultParams: { runMode: "live" },
    configFields: [
      {
        key: "runMode",
        label: "运行模式",
        type: "select",
        defaultValue: "live",
        required: true,
        options: [
          { label: "真机", value: "live" },
        ],
      },
    ],
    outputs: [
      { name: "start_time", type: "string", label: "启动时间" },
      { name: "input", type: "object", label: "启动输入" },
    ],
    yamlMapping: { taskType: "start" },
  }),
  defineWorkflowNode({
    type: "logic.loop",
    category: "logic",
    label: "循环",
    description: "按固定次数重复执行循环内部节点。",
    summary: "固定次数循环",
    icon: "循",
    runnerType: "internal",
    defaultParams: {
      loop_mode: "count",
      iteration_max: 3,
    },
    configFields: [
      {
        key: "loop_mode",
        label: "循环模式",
        type: "select",
        defaultValue: "count",
        required: true,
        options: [
          { label: "固定次数循环", value: "count" },
        ],
      },
      {
        key: "iteration_max",
        label: "循环次数",
        type: "number",
        defaultValue: 3,
        required: true,
        min: 1,
        max: 100,
        step: 1,
      },
    ],
    outputs: [
      { name: "contract_version", type: "integer", label: "循环变量契约版本" },
      { name: "loop_mode", type: "string", label: "循环模式" },
      { name: "iteration_max", type: "integer", label: "循环次数" },
      { name: "completed_iterations", type: "integer", label: "已完成循环次数" },
      { name: "iteration_results", type: "array", label: "循环迭代结果" },
      { name: "iterations", type: "array", label: "循环迭代详情" },
      { name: "last_iteration", type: "object", label: "最后一次迭代详情" },
    ],
    yamlMapping: { taskType: "loop" },
  }),
  defineWorkflowNode({
    type: "action.qr_pose_skill",
    category: "action",
    label: "二维码定位",
    description:
      "运行前回到初始拍照点位的手臂和腰部姿态，调用机器人侧二维码定位能力，输出可供后续位姿调整引用的 pose/action_data。",
    summary: "通过二维码定位",
    runnerType: "yaml",
    defaultParams: {
      robot_serial: "",
      project_name: "",
      map_name: "",
      initial_photo_point_name: "",
      arm: "left_arm",
      camera_id: "hand_left_color",
      timeout: 60,
      min_markers: 3,
      return_to_initial_photo_pose: true,
      return_pose_speed: 0.03,
      return_pose_timeout: 50,
      targetPointNames: [],
    },
    configFields: [
      {
        key: "robot_serial",
        label: "机器人 SN",
        type: "text",
        defaultValue: "",
        required: true,
        placeholder: "例如: G2A0004BC01053",
      },
      {
        key: "project_name",
        label: "项目",
        type: "text",
        defaultValue: "",
        required: true,
        placeholder: "请选择二维码建图项目",
      },
      {
        key: "initial_photo_point_name",
        label: "点位配置",
        type: "text",
        defaultValue: "",
        required: true,
        placeholder: "请选择初始拍照点位",
      },
      {
        key: "timeout",
        label: "超时时长（秒）",
        type: "number",
        defaultValue: 60,
        min: 1,
        step: 1,
      },
    ],
    outputs: [
      { name: "detail", type: "object", label: "定位详情" },
      { name: "action_data", type: "object", label: "目标点位姿引用" },
      { name: "poses", type: "object", label: "目标点位姿集合" },
      { name: "pose", type: "pose", label: "默认目标位姿" },
      { name: "quality", type: "object", label: "定位质量" },
      { name: "initial_photo_return", type: "object", label: "回拍照点位结果" },
    ],
    yamlMapping: { taskType: "action" },
  }),
  defineWorkflowNode({
    type: "action.motion_plan_skill",
    category: "action",
    label: "位姿调整-位控",
    description: "配置机械臂目标位姿或关节角，并可引用上游节点输出变量。",
    summary: "位姿/关节目标配置",
    runnerType: "yaml",
    defaultParams: {
      left_arm_enabled: true,
      left_arm_control_type: "ABS_JOINT",
      left_arm_action_data: "[0, 0, 0, 0, 0, 0, 0]",
      right_arm_enabled: false,
      right_arm_control_type: "ABS_JOINT",
      right_arm_action_data: "[0, 0, 0, 0, 0, 0, 1]",
      waist_enabled: false,
      waist_control_type: "ABS_JOINT",
      waist_action_data: "[0, 0, 0, 0, 0]",
      speed: 0.5,
      timeout: 50,
    },
    configFields: [
      {
        key: "left_arm_enabled",
        label: "启用左臂",
        type: "boolean",
        defaultValue: true,
      },
      {
        key: "left_arm_control_type",
        label: "左臂控制类型",
        type: "select",
        defaultValue: "ABS_JOINT",
        options: [
          { label: "绝对位姿", value: "ABS_POSE" },
          { label: "相对位姿", value: "DELTA_POSE" },
          { label: "绝对关节角", value: "ABS_JOINT" },
        ],
      },
      {
        key: "left_arm_action_data",
        label: "左臂动作数据",
        type: "textarea",
        defaultValue: "[0, 0, 0, 0, 0, 0, 0]",
        rows: 2,
        placeholder: "变量引用或数组，例如 [J1, J2, J3, J4, J5, J6, J7]",
      },
      {
        key: "right_arm_enabled",
        label: "启用右臂",
        type: "boolean",
        defaultValue: false,
      },
      {
        key: "right_arm_control_type",
        label: "右臂控制类型",
        type: "select",
        defaultValue: "ABS_JOINT",
        options: [
          { label: "绝对位姿", value: "ABS_POSE" },
          { label: "相对位姿", value: "DELTA_POSE" },
          { label: "绝对关节角", value: "ABS_JOINT" },
        ],
      },
      {
        key: "right_arm_action_data",
        label: "右臂动作数据",
        type: "textarea",
        defaultValue: "[0, 0, 0, 0, 0, 0, 1]",
        rows: 2,
        placeholder: "变量引用或数组，例如 [x, y, z, qx, qy, qz, qw]",
      },
      {
        key: "waist_enabled",
        label: "启用腰部",
        type: "boolean",
        defaultValue: false,
      },
      {
        key: "waist_control_type",
        label: "腰部控制类型",
        type: "select",
        defaultValue: "ABS_JOINT",
        options: [
          { label: "绝对关节角", value: "ABS_JOINT" },
        ],
      },
      {
        key: "waist_action_data",
        label: "腰部动作数据",
        type: "textarea",
        defaultValue: "[0, 0, 0, 0, 0]",
        rows: 2,
        placeholder: "变量引用或数组，例如 [J1, J2, J3, J4, J5]",
      },
      {
        key: "speed",
        label: "移动速度",
        type: "number",
        defaultValue: 0.5,
        min: 0.1,
        max: 1,
        step: 0.1,
      },
      {
        key: "timeout",
        label: "超时时长（秒）",
        type: "number",
        defaultValue: 50,
        min: 1,
        step: 1,
      },
    ],
    outputs: [],
    yamlMapping: { taskType: "action" },
  }),
  defineWorkflowNode({
    type: "action.force_control_skill",
    category: "action",
    label: "位姿调整-力控",
    description: "配置末端相对移动方向和受力停止阈值；真机执行前需完成 GDK 力控接口验证。",
    summary: "末端方向力控",
    runnerType: "yaml",
    defaultParams: {
      arm: "left_arm",
      method: "move_until_force",
      delta_xyz: [0, 0, 1],
      force_threshold: 10,
      timeout_s: 50,
      control_hz: 50,
      step: 0.01,
    },
    configFields: [
      {
        key: "arm",
        label: "机械臂",
        type: "select",
        defaultValue: "left_arm",
        required: true,
        options: [
          { label: "左臂", value: "left_arm" },
          { label: "右臂", value: "right_arm" },
        ],
      },
      {
        key: "delta_xyz",
        label: "末端相对移动方向",
        type: "textarea",
        defaultValue: [0, 0, 1],
        required: true,
        rows: 1,
        placeholder: "[x, y, z]",
      },
      {
        key: "method",
        label: "移动方式",
        type: "select",
        defaultValue: "move_until_force",
        required: true,
        options: [
          { label: "平滑移动", value: "smooth_move" },
          { label: "移动直到受力", value: "move_until_force" },
        ],
      },
      {
        key: "force_threshold",
        label: "外力阈值(N)",
        type: "number",
        defaultValue: 10,
        min: 0.001,
        step: 0.1,
      },
      {
        key: "timeout_s",
        label: "超时时长(s)",
        type: "number",
        defaultValue: 50,
        required: true,
        min: 0.001,
        step: 1,
      },
      {
        key: "control_hz",
        label: "控制频率(Hz)",
        type: "number",
        defaultValue: 50,
        required: true,
        min: 1,
        max: 100,
        step: 1,
      },
      {
        key: "step",
        label: "步长(m)",
        type: "number",
        defaultValue: 0.01,
        required: true,
        min: 0.001,
        max: 0.05,
        step: 0.001,
      },
    ],
    outputs: [],
    yamlMapping: { taskType: "action" },
  }),
  defineWorkflowNode({
    type: "action.script_skill",
    category: "action",
    label: "代码",
    description: "执行 executor 内置白名单代码，用于验证节点间参数传递。",
    summary: "承接二开扩展逻辑",
    runnerType: "yaml",
    defaultParams: {
      script_id: "code_echo_inputs",
      input_mappings: [],
      output_variables: [],
      timeout: 50,
    },
    configFields: [
      {
        key: "script_id",
        label: "代码名称",
        type: "select",
        defaultValue: "code_echo_inputs",
        required: true,
        options: [
          { label: "变量回显", value: "code_echo_inputs" },
          { label: "开合度 +0.1", value: "code_opening_plus_0p1" },
          { label: "开合度 -0.1", value: "code_opening_minus_0p1" },
          { label: "末端控制", value: "code_move_end_effector" },
        ],
      },
    ],
    outputs: [],
    yamlMapping: { taskType: "action" },
  }),
  defineWorkflowNode({
    type: "action.control_end_effector_skill",
    category: "action",
    label: "末端控制",
    description: "调用 GDK move_ee_pos 控制左/右/双末端执行器开合。",
    summary: "末端执行器开合控制",
    runnerType: "yaml",
    defaultParams: {
      target_end: "left_tool",
      end_effector_type: "",
      opening: 0.5,
      left_end_effector_type: "",
      left_opening: 0.5,
      right_end_effector_type: "",
      right_opening: 0.5,
      timeout: 20,
      post_wait_seconds: 1,
    },
    configFields: [
      {
        key: "target_end",
        label: "目标末端",
        type: "select",
        defaultValue: "left_tool",
        required: true,
        options: [
          { label: "左末端", value: "left_tool" },
          { label: "右末端", value: "right_tool" },
          { label: "双末端", value: "dual_tool" },
        ],
      },
      {
        key: "end_effector_type",
        label: "末端型号",
        type: "text",
        defaultValue: "",
        placeholder: "由机器人上报",
      },
      {
        key: "opening",
        label: "开合度(0~1)",
        type: "number",
        defaultValue: 0.5,
        required: true,
        min: 0,
        max: 1,
        step: 0.01,
      },
      {
        key: "timeout",
        label: "超时时长（秒）",
        type: "number",
        defaultValue: 20,
        min: 1,
        step: 1,
      },
      {
        key: "post_wait_seconds",
        label: "指令后等待秒数(s)",
        type: "number",
        defaultValue: 1,
        min: 0,
        step: 0.1,
      },
    ],
    outputs: [
      { name: "actual_openness", type: "array", label: "末端实际开合度" },
      { name: "target_end", type: "string", label: "目标末端" },
      { name: "end_effector_type", type: "string", label: "末端型号" },
    ],
    yamlMapping: { taskType: "action" },
  }),
  defineWorkflowNode({
    type: "logic.timer",
    category: "logic",
    label: "定时器",
    description: "等待指定时长后继续执行后续节点。",
    summary: "等待时长触发",
    icon: "时",
    runnerType: "internal",
    defaultParams: {
      timer_mode: "rel",
      duration: 0,
    },
    configFields: [
      {
        key: "timer_mode",
        label: "时间模式",
        type: "select",
        defaultValue: "rel",
        required: true,
        options: [
          { label: "等待时长", value: "rel" },
        ],
      },
      {
        key: "duration",
        label: "等待时长（s）",
        type: "number",
        defaultValue: 0,
        required: true,
        min: 0,
        step: 0.1,
      },
    ],
    outputs: [
      { name: "duration", type: "number", label: "等待时长" },
      { name: "elapsed_seconds", type: "number", label: "实际等待秒数" },
    ],
    yamlMapping: { taskType: "timer" },
  }),
  defineWorkflowNode({
    type: "special.end",
    category: "special",
    label: "结束",
    description: "工作流出口，负责声明结束状态。",
    summary: "工作流结束",
    runnerType: "internal",
    defaultParams: { resultStatus: "success" },
    configFields: [
      {
        key: "resultStatus",
        label: "结束状态",
        type: "select",
        defaultValue: "success",
        required: true,
        options: [
          { label: "成功", value: "success" },
          { label: "失败", value: "failed" },
        ],
      },
    ],
    outputs: [
      { name: "end_time", type: "string", label: "结束时间" },
      { name: "summary", type: "object", label: "结果摘要" },
    ],
    yamlMapping: { taskType: "end" },
  }),
  // 以下为占位节点：仅用于节点库展示和编排占位，暂未接入实际执行能力。
  defineWorkflowNode({
    type: "action.high_precision_navigation_skill",
    category: "action",
    label: "高精度导航",
    description: "配置高精度地图与导航目标；导航执行 runtime 待真机验证后接入",
    summary: "高精度路径规划",
    runnerType: "yaml",
    defaultParams: {
      navigation_mode: "waypoint_id",
      map_id: null,
      map_name: "",
      waypoint_ids: "1",
      target_pose: "[0, 0, 0, 0, 0, 0, 1]",
      timeout: 50,
    },
    configFields: [
      {
        key: "navigation_mode",
        label: "导航类型",
        type: "select",
        defaultValue: "waypoint_id",
        required: true,
        options: [
          { label: "导航点 ID", value: "waypoint_id" },
          { label: "绝对位置", value: "absolute_pose" },
        ],
      },
      {
        key: "map_id",
        label: "地图ID",
        type: "number",
        defaultValue: null,
        min: 0,
        max: 255,
        step: 1,
      },
      {
        key: "map_name",
        label: "高精度地图",
        type: "text",
        defaultValue: "",
        placeholder: "请输入地图名称",
      },
      {
        key: "waypoint_ids",
        label: "导航点 ID",
        type: "textarea",
        defaultValue: "",
        rows: 3,
        placeholder: "多个导航点可换行填写",
      },
      {
        key: "target_pose",
        label: "绝对位置",
        type: "textarea",
        defaultValue: "[0, 0, 0, 0, 0, 0, 1]",
        rows: 3,
        placeholder: "例如: [x, y, z, qx, qy, qz, qw]",
      },
      {
        key: "timeout",
        label: "超时时长（秒）",
        type: "number",
        defaultValue: 50,
        min: 1,
        step: 1,
      },
    ],
    outputs: [
      { name: "navigation_status", type: "string", label: "导航状态" },
      { name: "arrived", type: "boolean", label: "是否到达" },
      { name: "detail", type: "object", label: "导航详情" },
    ],
    yamlMapping: { taskType: "action" },
  }),
  defineWorkflowNode({
    type: "logic.condition",
    category: "logic",
    label: "条件判断",
    description: "条件分支执行能力暂未接入",
    summary: "按表达式选择分支",
    runnerType: "internal",
    defaultParams: {
      branches: [
        {
          id: "branch-1",
          name: "分支1",
          logic: "AND",
          conditions: [
            {
              id: "condition-1",
              variable_ref: "",
              operator: "",
              compare_value: "",
            },
          ],
        },
      ],
    },
    configFields: [],
    outputs: [
      { name: "matched", type: "boolean", label: "条件是否命中" },
      { name: "matched_branch", type: "string", label: "命中分支" },
    ],
    yamlMapping: { taskType: "condition" },
  }),
  defineWorkflowNode({
    type: "action.rl_inference_skill",
    category: "action",
    label: "RL模型推理",
    description: "强化学习推理能力暂未接入",
    summary: "强化学习推理节点",
    runnerType: "yaml",
    defaultParams: {},
    configFields: [],
    outputs: [],
    yamlMapping: { taskType: "action" },
  }),
  defineWorkflowNode({
    type: "logic.parallel",
    category: "logic",
    label: "并行",
    description: "并行分支执行能力暂未接入",
    summary: "同步执行多段子流程",
    runnerType: "internal",
    defaultParams: {},
    configFields: [],
    outputs: [],
    yamlMapping: { taskType: "parallel" },
  }),
];

const now = (): string => new Date().toISOString();

const stringifyJson = (value: unknown): string => JSON.stringify(value ?? {});

export const seedNodeDefinitions = (db: Database.Database): number => {
  const timestamp = now();
  const statement = db.prepare(
    `
      INSERT INTO node_definitions (
        id, type, category, label, description, summary, icon,
        default_params, config_schema, output_schema, config_fields,
        output_variables, yaml_mapping, runner_type,
        enabled, sort_order, created_at, updated_at
      ) VALUES (
        @id, @type, @category, @label, @description, @summary, @icon,
        @defaultParams, @configSchema, @outputSchema, @configFields,
        @outputVariables, @yamlMapping, @runnerType,
        @enabled, @sortOrder, @createdAt, @updatedAt
      )
      ON CONFLICT(type) DO UPDATE SET
        category = excluded.category,
        label = excluded.label,
        description = excluded.description,
        summary = excluded.summary,
        icon = excluded.icon,
        default_params = excluded.default_params,
        config_schema = excluded.config_schema,
        output_schema = excluded.output_schema,
        config_fields = excluded.config_fields,
        output_variables = excluded.output_variables,
        yaml_mapping = excluded.yaml_mapping,
        runner_type = excluded.runner_type,
        enabled = excluded.enabled,
        sort_order = excluded.sort_order,
        updated_at = excluded.updated_at
    `,
  );

  const seedTransaction = db.transaction((): number => {
    let inserted = 0;

    for (const [index, definition] of NODE_DEFINITION_SEEDS.entries()) {
      const result = statement.run({
        id: definition.type,
        type: definition.type,
        category: definition.category,
        label: definition.label,
        description: definition.description,
        summary: definition.summary,
        icon: definition.icon ?? null,
        defaultParams: stringifyJson(definition.defaultParams),
        configSchema: stringifyJson(definition.configSchema),
        outputSchema: stringifyJson(definition.outputSchema),
        configFields: stringifyJson(definition.configFields),
        outputVariables: stringifyJson(definition.outputs),
        yamlMapping: stringifyJson(definition.yamlMapping ?? {}),
        runnerType: definition.runnerType,
        enabled: definition.enabled ? 1 : 0,
        sortOrder: index,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      inserted += result.changes;
    }

    return inserted;
  });

  return seedTransaction() as number;
};
