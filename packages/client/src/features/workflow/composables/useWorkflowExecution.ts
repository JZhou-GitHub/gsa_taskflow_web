import {
  containsWorkflowVariableReference,
  isSingleNodeDebuggableType,
  type Application,
  type DagValidationResult,
  type ProgressEvent,
  type RobotGdkRecoveryState,
  type WorkflowDag,
} from "@geniestudio/shared";
import { ElMessage } from "element-plus";
import { computed, onMounted, onUnmounted, ref, type Ref } from "vue";
import type { WorkflowFlowNode } from "@/features/workflow/composables/useWorkflowDag";
import { useI18n } from "@/i18n";
import { debugLog, ensureApi, getErrorMessage, getResultErrorMessage, ipcTimeout } from "@/utils/ipc";

type WorkflowExecutionDeps = {
  application: Ref<Application | null>;
  validationResult: Ref<DagValidationResult>;
  currentDag: Ref<WorkflowDag>;
  nodes: Ref<WorkflowFlowNode[]>;
};

// 工作流执行：Renderer 保持 workflowApi 契约，实际执行由 Main 通过 MQTT 下发 taskflow YAML。
// 启动 / 停止 / 进度订阅都在组合式内部完成，页面只消费状态与按钮。
export const useWorkflowExecution = (deps: WorkflowExecutionDeps) => {
  const { application, validationResult, currentDag, nodes } = deps;
  const { t } = useI18n();

  const executing = ref(false);
  const executionId = ref<string | null>(null);
  const executionProgress = ref<ProgressEvent[]>([]);
  const singleNodeDebuggingNodeId = ref<string | null>(null);
  const stopRequested = ref(false);
  const confirmingRecovery = ref(false);
  const recoveryConfirmed = ref(false);
  const recoverySyncing = ref(false);
  const syncedRecoveryState = ref<RobotGdkRecoveryState | null>(null);
  let unsubscribeWorkflowProgress: (() => void) | null = null;

  const executionStatusLabel = computed(() => {
    if (recoveryConfirmationVisible.value) return t("停止未确认");
    if (!executing.value && !executionId.value) return "";
    if (executing.value && singleNodeDebuggingNodeId.value) return t("单节点调测中...");
    if (executing.value && stopRequested.value) return t("停止中...");
    if (executing.value) return t("运行中...");
    const lastEvent = executionProgress.value[0];
    if (!lastEvent) return t("就绪");
    if (lastEvent.type === "execution_stop_unconfirmed" && recoveryConfirmed.value) {
      return t("恢复已确认");
    }
    const labelMap: Record<string, string> = {
      execution_started: "执行已启动",
      node_start: "节点执行中",
      node_end: "节点完成",
      node_error: "节点失败",
      log: "运行日志",
      execution_complete: "执行完成",
      execution_stopped: "已停止",
      execution_stop_unconfirmed: "停止未确认",
    };
    return t(labelMap[lastEvent.type] ?? lastEvent.type);
  });

  const executionStatusClass = computed(() => {
    if (executing.value) return "workflow-exec-bar--running";
    if (recoveryConfirmationVisible.value) return "workflow-exec-bar--warning";
    const lastEvent = executionProgress.value[0];
    if (!lastEvent) return "";
    if (lastEvent.type === "execution_complete") return "workflow-exec-bar--ok";
    if (lastEvent.type === "execution_stop_unconfirmed") {
      return recoveryConfirmed.value ? "workflow-exec-bar--ok" : "workflow-exec-bar--warning";
    }
    if (lastEvent.type === "execution_stopped") return "";
    if (lastEvent.type === "node_error") return "workflow-exec-bar--error";
    return "";
  });

  const isSyncedRecoveryRequired = computed(() =>
    isRecoveryStateRequired(syncedRecoveryState.value),
  );
  const recoveryConfirmationVisible = computed(() => {
    const lastEvent = executionProgress.value[0];
    return (
      (lastEvent?.type === "execution_stop_unconfirmed" || isSyncedRecoveryRequired.value)
      && !recoveryConfirmed.value
    );
  });
  const recoveryControlLocked = computed(
    () => recoveryConfirmationVisible.value || confirmingRecovery.value || recoverySyncing.value,
  );

  const ensureWorkflowApi = () => ensureApi(window.workflowApi, "workflowApi");
  const ensureRobotApi = () => ensureApi(window.robotApi, "robotApi");

  const pushProgressEvent = (event: ProgressEvent) => {
    executionProgress.value = [event, ...executionProgress.value].slice(0, 50);
    updateCanvasNodeStatus(event);
  };

  const resetCanvasNodeStatuses = () => {
    nodes.value = nodes.value.map((node) => ({
      ...node,
      data: {
        ...node.data,
        runStatus: undefined,
      },
    }));
  };

  const markRunningNodesCanceled = () => {
    nodes.value = nodes.value.map((node) =>
      node.data.runStatus === "RUNNING"
        ? {
            ...node,
            data: {
              ...node.data,
              runStatus: "CANCELED",
            },
          }
        : node,
    );
  };

  const updateCanvasNodeStatus = (event: ProgressEvent) => {
    if (event.type === "execution_started") {
      resetCanvasNodeStatuses();
      return;
    }
    if (event.type === "execution_stopped" || event.type === "execution_stop_unconfirmed") {
      markRunningNodesCanceled();
      return;
    }

    if (!event.nodeId) {
      return;
    }

    const status =
      event.type === "node_start"
        ? "RUNNING"
        : event.type === "node_end"
          ? isStoppedNodeEvent(event)
            ? "CANCELED"
            : "OVER"
          : event.type === "node_error"
            ? "ERROR"
            : undefined;
    if (!status) {
      return;
    }

    nodes.value = nodes.value.map((node) =>
      node.id === event.nodeId
        ? {
            ...node,
            data: {
              ...node.data,
              runStatus: status,
            },
          }
        : node,
    );
  };

  const runWorkflow = async () => {
    const workflowApi = ensureWorkflowApi();
    if (!workflowApi || !application.value) {
      return;
    }
    if (executing.value) {
      ElMessage.warning(t("当前已有执行在进行中"));
      return;
    }
    if (recoveryControlLocked.value) {
      ElMessage.warning(t("请先确认恢复后再运行"));
      return;
    }

    // 完整运行下发当前画布 DAG 快照；保存按钮只影响应用持久化，不影响本次执行语义。
    // 校验结果复用画布的 validationResult computed，避免重复跑一遍 validateWorkflowDag。
    if (!validationResult.value.valid) {
      ElMessage.error(t("DAG 校验未通过，请先修复错误"));
      return;
    }

    if (!(await ensureControlRecoveryCleared())) {
      return;
    }

    executing.value = true;
    executionProgress.value = [];
    executionId.value = null;
    singleNodeDebuggingNodeId.value = null;
    stopRequested.value = false;
    recoveryConfirmed.value = false;
    resetCanvasNodeStatuses();

    try {
      const result = await ipcTimeout(
        t("启动执行"),
        workflowApi.execute({
          applicationId: application.value.id,
          mode: "live",
          dag: currentDag.value,
        }),
        12000,
      );

      if (!result.ok) {
        ElMessage.error(getResultErrorMessage(result));
        executing.value = false;
        singleNodeDebuggingNodeId.value = null;
        stopRequested.value = false;
        recoveryConfirmed.value = false;
        return;
      }

      executionId.value = result.data.executionId;
      ElMessage.success(t("工作流 YAML 已下发"));
      debugLog("工作流 YAML 已下发", { executionId: result.data.executionId });
    } catch (error) {
      ElMessage.error(getErrorMessage(error, t("启动执行失败")));
      executing.value = false;
      singleNodeDebuggingNodeId.value = null;
      stopRequested.value = false;
      recoveryConfirmed.value = false;
    }
  };

  const runSingleNode = async (nodeId: string) => {
    const workflowApi = ensureWorkflowApi();
    if (!workflowApi || !application.value) {
      return;
    }
    if (executing.value) {
      ElMessage.warning(t("当前已有执行在进行中"));
      return;
    }
    if (recoveryControlLocked.value) {
      ElMessage.warning(t("请先确认恢复后再运行"));
      return;
    }

    const node = currentDag.value.nodes.find((item) => item.id === nodeId);
    if (!node) {
      ElMessage.error(t("单节点调测目标节点不存在"));
      return;
    }
    if (!isSingleNodeDebuggableType(node.type)) {
      ElMessage.warning(t("当前节点类型暂不支持单节点调测"));
      return;
    }
    if (containsWorkflowVariableReference(node.params)) {
      ElMessage.error(t("单节点调测不支持上游变量引用，请运行完整流程"));
      return;
    }

    if (!(await ensureControlRecoveryCleared())) {
      return;
    }

    executing.value = true;
    executionProgress.value = [];
    executionId.value = null;
    singleNodeDebuggingNodeId.value = nodeId;
    stopRequested.value = false;
    recoveryConfirmed.value = false;
    resetCanvasNodeStatuses();

    try {
      const result = await ipcTimeout(
        t("启动单节点调测"),
        workflowApi.executeNode({
          applicationId: application.value.id,
          mode: "live",
          dag: currentDag.value,
          nodeId,
        }),
        12000,
      );

      if (!result.ok) {
        ElMessage.error(getResultErrorMessage(result));
        executing.value = false;
        singleNodeDebuggingNodeId.value = null;
        stopRequested.value = false;
        recoveryConfirmed.value = false;
        return;
      }

      executionId.value = result.data.executionId;
      ElMessage.success(t("单节点调测 YAML 已下发"));
      debugLog("单节点调测 YAML 已下发", {
        executionId: result.data.executionId,
        nodeId,
      });
    } catch (error) {
      ElMessage.error(getErrorMessage(error, t("启动单节点调测失败")));
      executing.value = false;
      singleNodeDebuggingNodeId.value = null;
      stopRequested.value = false;
      recoveryConfirmed.value = false;
    }
  };

  const stopWorkflow = async () => {
    const workflowApi = ensureWorkflowApi();
    if (!workflowApi || !executionId.value) {
      return;
    }

    try {
      const result = await ipcTimeout(
        t("停止执行"),
        workflowApi.stop({ executionId: executionId.value }),
        12000,
        "",
      );

      if (!result.ok) {
        ElMessage.error(getResultErrorMessage(result));
        return;
      }
      stopRequested.value = true;
      ElMessage.info(t("停止请求已发送，等待执行器确认"));
    } catch (error) {
      ElMessage.error(getErrorMessage(error, t("停止执行失败")));
    }
  };

  const confirmGdkRecovery = async () => {
    const robotApi = ensureRobotApi();
    if (!robotApi || confirmingRecovery.value) {
      return;
    }

    confirmingRecovery.value = true;
    try {
      const result = await ipcTimeout(
        t("确认恢复"),
        robotApi.confirmGdkRecovery(),
        20_000,
        "",
      );

      if (!result.ok) {
        ElMessage.error(getResultErrorMessage(result));
        return;
      }
      syncedRecoveryState.value = {
        available: true,
        backend: result.data.backend,
        action: "get_gdk_recovery_state",
        checkedAt: result.data.collectedAt,
        source: "get_current_pose",
        required: false,
        confirmed: true,
        state: result.data.gdk_recovery?.state ?? "CONFIRMED",
        robot_stop_confirmed: true,
        ...(result.data.gdk_recovery ? { gdk_recovery: result.data.gdk_recovery } : {}),
      };
      recoveryConfirmed.value = true;
      ElMessage.success(t("恢复确认完成"));
    } catch (error) {
      ElMessage.error(getErrorMessage(error, t("恢复确认失败")));
    } finally {
      confirmingRecovery.value = false;
    }
  };

  const syncGdkRecoveryState = async (
    options: { silent?: boolean } = {},
  ): Promise<RobotGdkRecoveryState | null> => {
    const robotApi = ensureApi(window.robotApi, "robotApi", !options.silent);
    if (!robotApi || recoverySyncing.value) {
      return null;
    }

    recoverySyncing.value = true;
    try {
      const result = await ipcTimeout(
        t("同步 GDK 恢复状态"),
        robotApi.getGdkRecoveryState(),
        10_000,
        "",
      );

      if (!result.ok) {
        if (!options.silent) {
          ElMessage.error(getResultErrorMessage(result));
        }
        return null;
      }

      syncedRecoveryState.value = result.data;
      recoveryConfirmed.value = !isRecoveryStateRequired(result.data);
      return result.data;
    } catch (error) {
      if (!options.silent) {
        ElMessage.error(getErrorMessage(error, t("GDK 恢复状态同步失败")));
      } else {
        debugLog("GDK 恢复状态同步失败", error);
      }
      return null;
    } finally {
      recoverySyncing.value = false;
    }
  };

  const ensureControlRecoveryCleared = async (): Promise<boolean> => {
    const state = await syncGdkRecoveryState({ silent: false });
    if (!state) {
      return false;
    }
    if (isRecoveryStateRequired(state)) {
      ElMessage.warning(t("当前恢复门仍处于 STOP_UNCONFIRMED，请先确认恢复"));
      return false;
    }
    return true;
  };

  onMounted(() => {
    void syncGdkRecoveryState({ silent: true });

    const workflowApi = ensureWorkflowApi();
    if (workflowApi) {
      unsubscribeWorkflowProgress = workflowApi.onProgress((event) => {
        pushProgressEvent(event);
        if (
          event.type === "execution_complete" ||
          event.type === "execution_stopped" ||
          event.type === "execution_stop_unconfirmed"
        ) {
          executing.value = false;
          singleNodeDebuggingNodeId.value = null;
          stopRequested.value = false;
          if (event.type === "execution_complete" && event.data?.status === "failed") {
            ElMessage.error(t("执行失败"));
          } else if (event.type === "execution_stop_unconfirmed") {
            recoveryConfirmed.value = false;
            ElMessage.warning(t("工作流已取消，机器人停止未确认"));
          } else {
            const label = event.type === "execution_complete" ? "执行完成" : "已停止";
            ElMessage.success(t(label));
          }
        }
        if (event.type === "node_error") {
          executing.value = false;
          singleNodeDebuggingNodeId.value = null;
          const errorMessage =
            typeof event.data?.error === "string" ? event.data.error : t("未知错误");
          ElMessage.error(t("节点执行失败: {error}", { error: errorMessage }));
        }
      });
    }
  });

  onUnmounted(() => {
    unsubscribeWorkflowProgress?.();
    unsubscribeWorkflowProgress = null;
  });

  return {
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
  };
};

const isStoppedNodeEvent = (event: ProgressEvent): boolean => {
  const status = normalizeProgressState(event.data?.status);
  const state = normalizeProgressState(event.data?.state);
  return (
    status === "stopped"
    || status === "canceled"
    || status === "cancelled"
    || status === "stop_unconfirmed"
    || state === "stopped"
    || state === "canceled"
    || state === "cancelled"
    || state === "stop_unconfirmed"
    || readRawStopState(event.data?.raw) === "stop_unconfirmed"
  );
};

const normalizeProgressState = (value: unknown): string | null => {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value.trim().toLowerCase();
  return normalized || null;
};

const isRecoveryStateRequired = (state: RobotGdkRecoveryState | null): boolean => {
  if (!state) {
    return false;
  }
  return (
    state.required === true
    || state.robot_stop_confirmed === false
    || normalizeProgressState(state.state) === "stop_unconfirmed"
    || state.gdk_recovery?.required === true
    || state.gdk_recovery?.robot_stop_confirmed === false
    || normalizeProgressState(state.gdk_recovery?.state) === "stop_unconfirmed"
    || normalizeProgressState(state.gdk_recovery?.requirement?.state) === "stop_unconfirmed"
  );
};

const readRawStopState = (value: unknown): string | null => {
  if (!isRecord(value)) {
    return null;
  }
  return normalizeProgressState(value.stop_state) ?? normalizeProgressState(value.stopState);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
