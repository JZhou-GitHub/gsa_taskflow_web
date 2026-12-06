<script setup lang="ts">
import "@/features/workflow/styles/page.css";
import "@/features/workflow/styles/shared.css";
import {
  generateTaskflowYaml,
  getPublicWorkflowNodeOutputs,
  summarizeWorkflowDag,
  type Application,
  type DagValidationIssue,
} from "@geniestudio/shared";
import { VueFlow, useVueFlow } from "@vue-flow/core";
import {
  Back,
  CircleCheck,
  Connection,
  DocumentChecked,
  InfoFilled,
  Refresh,
  SwitchButton,
  VideoPause,
  VideoPlay,
} from "@element-plus/icons-vue";
import { ElMessage } from "element-plus";
import type { Component } from "vue";
import { computed, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import WorkflowCanvasEdge from "@/features/workflow/components/WorkflowCanvasEdge.vue";
import WorkflowCanvasNode from "@/features/workflow/components/WorkflowCanvasNode.vue";
import WorkflowConfigPanel from "@/features/workflow/components/WorkflowConfigPanel.vue";
import WorkflowMqttPanel from "@/features/workflow/components/WorkflowMqttPanel.vue";
import WorkflowPalette from "@/features/workflow/components/WorkflowPalette.vue";
import WorkflowValidationPanel from "@/features/workflow/components/WorkflowValidationPanel.vue";
import WorkflowYamlPanel from "@/features/workflow/components/WorkflowYamlPanel.vue";
import { useMqttPanel } from "@/features/workflow/composables/useMqttPanel";
import { useNodeCatalog } from "@/features/workflow/composables/useNodeCatalog";
import { useWorkflowCanvas } from "@/features/workflow/composables/useWorkflowCanvas";
import { useWorkflowDag } from "@/features/workflow/composables/useWorkflowDag";
import { useWorkflowExecution } from "@/features/workflow/composables/useWorkflowExecution";
import { useI18n } from "@/i18n";
import { normalizeExecutorBrokerUrl } from "@/utils/executorConnection";
import { debugLog, ensureApi, getErrorMessage, getResultErrorMessage, ipcTimeout } from "@/utils/ipc";

// WorkflowPage 承担一期主工作台：画布编排、节点配置、YAML 预览和 MQTT 下发。
// 二维码建图、点位录制等现场工具按 V2 方案进入二期页面。
// 节点库 / DAG / 联调 / 执行 / 画布交互 / 运动力控配置 / 通用字段 / 各侧栏 panel
// 已下沉到 composables 与子组件，本文件只保留应用生命周期与页面编排。

const route = useRoute();
const router = useRouter();
const { locale, t } = useI18n();
const SAVE_VALIDATION_RUNTIME_KEY = "saveValidationEnabled";

const nodeTypes: Record<string, Component> = {
  workflow: WorkflowCanvasNode,
};
const { screenToFlowCoordinate } = useVueFlow();

// ──── 节点库 ────
const {
  catalog,
  catalogGroupExpanded,
  groupedCatalog,
  getCatalogItem,
  toggleCatalogGroup,
  getCatalogDisplayLabel,
  getCatalogDisplaySummary,
  loadNodeDefinitions,
} = useNodeCatalog();

const singleNodeExecutionBridge = {
  runSingleNode: (_nodeId: string): void | Promise<void> => undefined,
  isExecuting: (): boolean => false,
  isNodeDebugging: (_nodeId: string): boolean => false,
};

// ──── DAG 画布状态 ────
const {
  nodes,
  edges,
  selectedNodeId,
  configDrawerOpen,
  currentDag,
  validationResult,
  validationErrors,
  selectedNode,
  selectedWorkflowNode,
  selectedNodeEdgeStats,
  selectedNodeIssues,
  hydrateDag,
  addWorkflowNode,
  deleteNodeById,
  deleteConditionBranchEdges,
  handleConnect,
} = useWorkflowDag({
  catalog,
  getCatalogItem,
  getCatalogDisplayLabel,
  onRunSingleNode: (nodeId) => {
    void singleNodeExecutionBridge.runSingleNode(nodeId);
  },
  isSingleNodeRunDisabled: () => singleNodeExecutionBridge.isExecuting(),
  isSingleNodeDebugging: (nodeId) => singleNodeExecutionBridge.isNodeDebugging(nodeId),
});

// ──── 画布交互（拖拽 / 选择 / 键盘 / 校验定位） ────
const {
  workflowCanvasRef,
  canvasDropActive,
  addNodeFromCatalog,
  handleCatalogPointerUp,
  handleCatalogDragStart,
  handleCatalogDragEnd,
  handleCanvasDragOver,
  handleCanvasDragLeave,
  handleCanvasDrop,
  updateSelectedDisplayName,
  closeConfigDrawer,
  handleNodeClick,
  handleNodeDoubleClick,
  handleEdgeClick,
  handlePaneClick,
  focusIssue,
} = useWorkflowCanvas({
  screenToFlowCoordinate,
  nodes,
  edges,
  selectedNodeId,
  configDrawerOpen,
  selectedNode,
  addWorkflowNode,
  deleteNodeById,
  getCatalogItem,
});

// ──── 应用与持久化 ────
const application = ref<Application | null>(null);
const loading = ref(false);
const saving = ref(false);
const infoDrawerOpen = ref(false);
const quickConnectDialogOpen = ref(false);
const quickConnectIp = ref("");

const saveValidationEnabled = computed({
  get: () => application.value?.runtime[SAVE_VALIDATION_RUNTIME_KEY] !== false,
  set: (enabled: boolean) => {
    if (!application.value) {
      return;
    }

    application.value = {
      ...application.value,
      runtime: {
        ...application.value.runtime,
        [SAVE_VALIDATION_RUNTIME_KEY]: enabled,
      },
    };
  },
});

const appId = computed(() => {
  const raw = route.params.appId;
  return Array.isArray(raw) ? raw[0] : raw;
});

const ensureDbApi = () => ensureApi(window.dbApi, "dbApi");

const createTaskflowExecutionId = (): string => {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }

  return `exec-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
};

const previewExecutionId = ref(createTaskflowExecutionId());

const buildTaskflowYaml = (executionId: string): string => {
  if (!application.value || !validationResult.value.valid) {
    return "";
  }

  try {
    return generateTaskflowYaml(currentDag.value, {
      name: application.value.name,
      executionId,
      nodeDefinitions: catalog.value,
    });
  } catch {
    return "";
  }
};

const createRunnableTaskflowYaml = (): string => {
  previewExecutionId.value = createTaskflowExecutionId();
  return buildTaskflowYaml(previewExecutionId.value);
};

const taskflowYamlPreview = computed(() => {
  return buildTaskflowYaml(previewExecutionId.value);
});

// ──── 联调 ────
const {
  mqttStatus,
  mqttForm,
  mqttTopic,
  mqttEvents,
  mqttConnecting,
  mqttDisconnecting,
  mqttPublishing,
  mqttConnected,
  mqttCanDisconnect,
  mqttStatusLabel,
  connectMqtt: connectMqttBase,
  disconnectMqtt,
  publishTaskflowYaml,
  formatMqttEventTime,
  formatMqttEventTitle,
  formatMqttEventDetail,
} = useMqttPanel({
  application,
  taskflowYamlPreview,
  createTaskflowYaml: createRunnableTaskflowYaml,
});

// ──── 工作流执行 ────
const {
  executing,
  executionId,
  executionProgress,
  singleNodeDebuggingNodeId,
  executionStatusLabel,
  executionStatusClass,
  recoveryConfirmationVisible,
  recoveryControlLocked,
  confirmingRecovery,
  recoverySyncing,
  runWorkflow,
  runSingleNode,
  stopWorkflow,
  confirmGdkRecovery,
  syncGdkRecoveryState,
} = useWorkflowExecution({
  application,
  validationResult,
  currentDag,
  nodes,
});

const connectMqtt = async () => {
  await connectMqttBase();
  if (mqttConnected.value) {
    void syncGdkRecoveryState({ silent: true });
  }
};

singleNodeExecutionBridge.runSingleNode = runSingleNode;
singleNodeExecutionBridge.isExecuting = () => executing.value || recoveryControlLocked.value;
singleNodeExecutionBridge.isNodeDebugging = (nodeId) => singleNodeDebuggingNodeId.value === nodeId;

// aside 宽度在运动 / 力控节点时切换，仍由页面持有。
const isSelectedMotionPlanNode = computed(
  () =>
    selectedWorkflowNode.value?.type === "action.motion_plan_skill" ||
    selectedWorkflowNode.value?.type === "action.force_control_skill",
);
const isSelectedCodeNode = computed(
  () => selectedWorkflowNode.value?.type === "action.script_skill",
);
const isSelectedConditionNode = computed(
  () => selectedWorkflowNode.value?.type === "logic.condition",
);
const isSelectedHighPrecisionNavigationNode = computed(
  () => selectedWorkflowNode.value?.type === "action.high_precision_navigation_skill",
);

const selectedNodeDefinition = computed(() =>
  selectedWorkflowNode.value ? getCatalogItem(selectedWorkflowNode.value.type) : undefined,
);
const selectedNodeOutputs = computed(() => {
  if (!selectedWorkflowNode.value) {
    return [];
  }
  return getPublicWorkflowNodeOutputs(selectedWorkflowNode.value, selectedNodeDefinition.value);
});
const selectedNodeConstraint = computed(() => {
  if (selectedWorkflowNode.value?.type === "special.start") {
    return t("唯一入口 / 无输入连线");
  }
  if (selectedWorkflowNode.value?.type === "special.end") {
    return t("流程出口 / 无输出连线");
  }
  return "";
});

// ──── 应用加载与保存 ────
const loadApplication = async () => {
  const dbApi = ensureDbApi();
  if (!dbApi) {
    return;
  }

  const applicationId = appId.value;
  if (!applicationId) {
    ElMessage.warning(t("请先从应用列表选择一个应用"));
    void router.push("/application");
    return;
  }

  loading.value = true;
  try {
    const result = await ipcTimeout(t("读取应用"), dbApi.getApplicationById(applicationId), 12000);

    if (!result.ok) {
      ElMessage.error(getResultErrorMessage(result));
      void router.push("/application");
      return;
    }

    application.value = result.data;
    hydrateDag(result.data.dag);
    previewExecutionId.value = createTaskflowExecutionId();
    debugLog("应用加载完成", {
      applicationId: result.data.id,
      name: result.data.name,
      dag: summarizeWorkflowDag(result.data.dag),
    });
  } catch (error) {
    debugLog("应用加载失败", error);
    ElMessage.error(getErrorMessage(error, t("读取应用失败")));
    void router.push("/application");
  } finally {
    loading.value = false;
  }
};

// ──── 页面初始化 ────
const initializeWorkflowPage = async () => {
  // 第 1 步：从 SQLite 加载节点定义
  const definitionsLoaded = await loadNodeDefinitions();
  if (!definitionsLoaded) {
    return;
  }
  // 第 2 步：加载应用数据，还原画布
  await loadApplication();
};

const saveDag = async () => {
  const dbApi = ensureDbApi();
  if (!dbApi || !application.value) {
    return;
  }

  // 阶段 A：构建 DAG（currentDag 是 computed，同 tick 内多次读取命中缓存，不会重复 buildDag）
  const dag = currentDag.value;
  // 阶段 B：校验（复用画布的 validationResult computed，避免重复跑一遍 validateWorkflowDag）
  const validation = validationResult.value;
  const firstError = validation.issues.find((issue) => issue.severity === "error");
  const skipSaveValidation = !saveValidationEnabled.value;
  if (firstError && !skipSaveValidation) {
    debugLog("DAG 校验阻止保存", {
      summary: summarizeWorkflowDag(dag, validation),
      firstError,
    });
    ElMessage.error(t(firstError.message));
    return;
  }
  if (firstError && skipSaveValidation) {
    debugLog("演示保存已跳过 DAG 校验", {
      summary: summarizeWorkflowDag(dag, validation),
      firstError,
    });
  }

  // 阶段 C：生成 YAML
  const taskflowYaml = validation.valid ? buildTaskflowYaml(previewExecutionId.value) : "";
  if (!taskflowYaml && !skipSaveValidation) {
    ElMessage.error(t("生成 taskflow YAML 失败"));
    return;
  }
  debugLog("开始保存 DAG/YAML", {
    applicationId: application.value.id,
    summary: summarizeWorkflowDag(dag, validation),
    yamlBytes: new Blob([taskflowYaml]).size,
  });

  saving.value = true;
  try {
    // 阶段 D：IPC 发送
    const result = await ipcTimeout(
      t("保存"),
      dbApi.updateApplication({
        id: application.value.id,
        runtime: {
          ...application.value.runtime,
          [SAVE_VALIDATION_RUNTIME_KEY]: saveValidationEnabled.value,
        },
        dag,
        taskflowYaml,
      }),
      12000,
      t("请确认 Electron 主进程和 SQLite 正常"),
    );

    if (!result.ok) {
      ElMessage.error(getResultErrorMessage(result));
      return;
    }

    ElMessage.success(taskflowYaml ? t("DAG 与 taskflow YAML 已保存") : t("DAG 已保存，已跳过校验"));
    debugLog("DAG/YAML 保存完成", { applicationId: application.value.id });
    await loadApplication();
  } catch (error) {
    debugLog("DAG/YAML 保存失败", error);
    ElMessage.error(getErrorMessage(error, t("保存 DAG/YAML 失败")));
  } finally {
    saving.value = false;
  }
};

const copyTaskflowYaml = async () => {
  const taskflowYaml = createRunnableTaskflowYaml();
  if (!taskflowYaml) {
    ElMessage.warning(t("暂无可复制的 YAML"));
    return;
  }

  try {
    await navigator.clipboard.writeText(taskflowYaml);
    ElMessage.success(t("YAML 已复制"));
  } catch {
    ElMessage.error(t("复制失败，请手动选择预览内容"));
  }
};

const backToApplications = () => {
  void router.push("/application");
};

const normalizeQuickConnectBrokerUrl = (value: string): string =>
  normalizeExecutorBrokerUrl(value);

const readAddressFromBrokerUrl = (value: string | undefined): string => {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) {
    return "";
  }

  try {
    const url = new URL(/^mqtts?:\/\//i.test(trimmed) ? trimmed : `mqtt://${trimmed}`);
    return url.host || trimmed.replace(/^mqtts?:\/\//i, "");
  } catch {
    return trimmed.replace(/^mqtts?:\/\//i, "");
  }
};

const connectRobot = () => {
  quickConnectIp.value = readAddressFromBrokerUrl(mqttStatus.value.brokerUrl || mqttForm.value.brokerUrl);
  quickConnectDialogOpen.value = true;
};

const submitQuickConnect = async () => {
  if (!quickConnectIp.value.trim()) {
    ElMessage.warning(t("请输入 Executor 地址"));
    return;
  }

  mqttForm.value = {
    ...mqttForm.value,
    mode: "mqtt",
    brokerUrl: normalizeQuickConnectBrokerUrl(quickConnectIp.value),
  };

  await connectMqtt();
  if (mqttConnected.value) {
    quickConnectDialogOpen.value = false;
  }
};

const focusInfoIssue = (issue: DagValidationIssue) => {
  focusIssue(issue);
  infoDrawerOpen.value = false;
};

onMounted(() => {
  void initializeWorkflowPage();
});
</script>

<template>
  <section class="workflow-page" v-loading="loading">
    <header class="workflow-topbar">
      <div class="workflow-brand-title">{{ t("擎匠平台·作业编排") }}</div>
      <div class="workflow-actions">
        <el-button size="small" :icon="Back" @click="backToApplications">{{ t("退出编辑器") }}</el-button>
        <el-button
          v-if="!executing && !recoveryConfirmationVisible"
          size="small"
          type="success"
          :icon="VideoPlay"
          :disabled="!validationResult.valid || recoveryControlLocked"
          :loading="recoverySyncing"
          @click="runWorkflow"
        >
          {{ t("运行") }}
        </el-button>
        <el-button
          v-else-if="executing"
          size="small"
          type="danger"
          :icon="VideoPause"
          @click="stopWorkflow"
        >
          {{ t("停止") }}
        </el-button>
        <el-button
          v-if="recoveryConfirmationVisible"
          size="small"
          type="warning"
          :icon="CircleCheck"
          :loading="confirmingRecovery"
          @click="confirmGdkRecovery"
        >
          {{ t("确认恢复") }}
        </el-button>
        <el-button size="small" :icon="InfoFilled" @click="infoDrawerOpen = true">{{ t("信息") }}</el-button>
        <el-button size="small" :icon="Refresh" @click="loadApplication">{{ t("重新加载") }}</el-button>
        <el-button size="small" type="primary" :icon="DocumentChecked" :loading="saving" @click="saveDag">
          {{ t("保存") }}
        </el-button>
      </div>
    </header>

    <div
      v-if="executionId || executing || recoveryConfirmationVisible"
      :class="['workflow-exec-bar', executionStatusClass]"
    >
      <span class="workflow-exec-bar__label">{{ executionStatusLabel }}</span>
      <span v-if="executionId" class="workflow-exec-bar__id">{{ t("执行 ID: {id}", { id: executionId }) }}</span>
    </div>

    <div class="workflow-editor">
      <WorkflowPalette
        :grouped-catalog="groupedCatalog"
        :catalog-group-expanded="catalogGroupExpanded"
        :toggle-catalog-group="toggleCatalogGroup"
        :handle-catalog-pointer-up="handleCatalogPointerUp"
        :add-node-from-catalog="addNodeFromCatalog"
        :handle-catalog-drag-start="handleCatalogDragStart"
        :handle-catalog-drag-end="handleCatalogDragEnd"
        :get-catalog-display-label="getCatalogDisplayLabel"
        :get-catalog-display-summary="getCatalogDisplaySummary"
      />

      <section class="workflow-canvas-region">
        <div class="workflow-canvas-toolbar">
          <div class="workflow-canvas-title">
            <h1>{{ application?.name ?? t("工作流编辑") }}</h1>
          </div>
          <div class="workflow-canvas-toolbar-actions">
            <button
              type="button"
              :class="['workflow-service-status', `workflow-service-status--${mqttStatus.state}`]"
              @click="connectRobot"
            >
              <span class="workflow-service-status__dot" />
              <span>{{ mqttStatusLabel }}</span>
              <small>{{ mqttStatus.brokerUrl || mqttTopic }}</small>
            </button>
            <el-button
              v-if="mqttConnected"
              size="small"
              :icon="SwitchButton"
              :loading="mqttDisconnecting"
              @click="disconnectMqtt"
            >
              {{ t("断开") }}
            </el-button>
            <el-button v-else size="small" :icon="Connection" :loading="mqttConnecting" @click="connectRobot">
              {{ t("连接 Executor") }}
            </el-button>
            <el-switch
              v-model="saveValidationEnabled"
              class="workflow-save-validation-switch"
              size="small"
              inline-prompt
              :active-text="t('校验')"
              :inactive-text="t('演示')"
              :aria-label="t('保存校验')"
              :title="t('关闭保存校验后，可在无机器人/无执行器演示环境保存草稿')"
            />
          </div>
        </div>

        <div class="workflow-canvas-stage">
          <div
            ref="workflowCanvasRef"
            :class="['workflow-canvas', { 'workflow-canvas--drop-active': canvasDropActive }]"
            @dragover="handleCanvasDragOver"
            @dragleave="handleCanvasDragLeave"
            @drop="handleCanvasDrop"
          >
            <VueFlow
              v-model:nodes="nodes"
              v-model:edges="edges"
              class="workflow-flow"
              :node-types="nodeTypes"
              :default-viewport="{ x: 0, y: 0, zoom: 1 }"
              :delete-key-code="null"
              :elevate-nodes-on-select="false"
              fit-view-on-init
              @connect="handleConnect"
              @node-click="handleNodeClick"
              @node-double-click="handleNodeDoubleClick"
              @edge-click="handleEdgeClick"
              @pane-click="handlePaneClick"
            >
              <template #edge-workflow="edgeProps">
                <WorkflowCanvasEdge v-bind="edgeProps" />
              </template>
            </VueFlow>
          </div>

          <aside
            :class="[
              'workflow-config-panel',
              {
                'workflow-config-panel--open': configDrawerOpen,
                'workflow-config-panel--motion': isSelectedMotionPlanNode,
                'workflow-config-panel--code': isSelectedCodeNode,
                'workflow-config-panel--condition': isSelectedConditionNode,
                'workflow-config-panel--high-precision-navigation': isSelectedHighPrecisionNavigationNode,
              },
            ]"
            :aria-hidden="!configDrawerOpen"
            :aria-label="t('节点配置')"
          >
            <WorkflowConfigPanel
              :selected-workflow-node="selectedWorkflowNode"
              :workflow-nodes="currentDag.nodes"
              :workflow-edges="currentDag.edges"
              :get-catalog-item="getCatalogItem"
              @close="closeConfigDrawer"
              @delete-condition-branch="deleteConditionBranchEdges"
              @update-display-name="updateSelectedDisplayName"
            />
          </aside>
        </div>
      </section>
    </div>

    <el-drawer
      v-model="infoDrawerOpen"
      :title="t('信息')"
      direction="rtl"
      size="420px"
      :modal="false"
      class="workflow-info-drawer"
    >
      <div class="workflow-info-panel">
        <section class="workflow-info-section">
          <div class="workflow-panel-title">{{ t("DAG 摘要") }}</div>
          <div class="workflow-info-grid">
            <div class="workflow-info-metric">
              <span>{{ t("节点") }}</span>
              <strong>{{ nodes.length }}</strong>
            </div>
            <div class="workflow-info-metric">
              <span>{{ t("连线") }}</span>
              <strong>{{ edges.length }}</strong>
            </div>
          </div>
        </section>

        <WorkflowValidationPanel
          :valid="validationResult.valid"
          :error-count="validationErrors.length"
          :issues="validationResult.issues"
          @focus="focusInfoIssue"
        />

        <WorkflowMqttPanel
          v-model:topic="mqttTopic"
          :mqtt-status="mqttStatus"
          :mqtt-form="mqttForm"
          :mqtt-events="mqttEvents"
          :mqtt-connected="mqttConnected"
          :mqtt-can-disconnect="mqttCanDisconnect"
          :mqtt-status-label="mqttStatusLabel"
          :mqtt-connecting="mqttConnecting"
          :mqtt-disconnecting="mqttDisconnecting"
          :mqtt-publishing="mqttPublishing"
          :taskflow-yaml-preview="taskflowYamlPreview"
          :connect-mqtt="connectMqtt"
          :disconnect-mqtt="disconnectMqtt"
          :publish-taskflow-yaml="publishTaskflowYaml"
          :format-mqtt-event-time="formatMqttEventTime"
          :format-mqtt-event-title="formatMqttEventTitle"
          :format-mqtt-event-detail="formatMqttEventDetail"
        />

        <WorkflowYamlPanel
          :yaml-preview="taskflowYamlPreview"
          @copy="copyTaskflowYaml"
        />

        <div v-if="executionProgress.length" class="workflow-exec-log">
          <div class="workflow-panel-title">{{ t("运行日志") }}</div>
          <div
            v-for="event in executionProgress"
            :key="`${event.timestamp}-${event.type}`"
            :class="['workflow-exec-event', `workflow-exec-event--${event.type}`]"
          >
            <span>{{ new Date(event.timestamp).toLocaleTimeString(locale, { hour12: false }) }}</span>
            <strong>{{ event.type }}</strong>
            <small v-if="event.nodeId && event.data?.nodeLabel">
              {{ event.data.nodeLabel }}
            </small>
            <small v-if="event.data?.error" class="workflow-exec-event__error">
              {{ event.data.error }}
            </small>
          </div>
        </div>
      </div>
    </el-drawer>

    <el-dialog
      v-model="quickConnectDialogOpen"
      append-to-body
      align-center
      class="workflow-quick-connect-dialog"
      width="420px"
      :show-close="false"
    >
      <el-form class="workflow-quick-connect-form" label-position="top" @submit.prevent>
        <el-form-item :label="t('Executor 地址')" required>
          <el-input
            v-model="quickConnectIp"
            size="large"
            :placeholder="t('请输入 Executor 地址（IP 或 IP:端口）')"
            autofocus
            @keyup.enter="submitQuickConnect"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <div class="workflow-quick-connect-actions">
          <el-button :disabled="mqttConnecting" @click="quickConnectDialogOpen = false">
            {{ t("关闭") }}
          </el-button>
          <el-button type="primary" :icon="Connection" :loading="mqttConnecting" @click="submitQuickConnect">
            {{ t("连接 Executor") }}
          </el-button>
        </div>
      </template>
    </el-dialog>
  </section>
</template>
