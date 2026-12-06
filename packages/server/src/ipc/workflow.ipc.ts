import { randomUUID } from "node:crypto";
import { ipcMain } from "../ipcShim";
import {
  buildSingleNodeDebugDag,
  fail,
  generateTaskflowYaml,
  IPC_CHANNELS,
  isTerminalExecutionStatus,
  ok,
  validateWorkflowDag,
  type ExecuteWorkflowInput,
  type ExecuteWorkflowNodeInput,
  type ExecutionRecord,
  type ExecutionStatus,
  type MqttEvent,
  type ProgressEvent,
  type StopWorkflowInput,
  type RpaasAuthSession,
  type WorkflowDag,
  type WorkflowNode,
} from "@geniestudio/shared";
import { applicationRepository } from "../applicationRepository";
import { executionRepository } from "../executionRepository";
import { mqttService } from "../mqttService";
import { nodeDefinitionRepository } from "../nodeDefinitionRepository";
import {
  buildTaskflowStatusTopic,
  parseTaskflowStatusEvent,
  resolveStatusNode,
  topicMatches,
  type ParsedTaskflowStatus,
  type ParsedTaskflowSubTask,
} from "../taskflowStatus";
import { buildConfiguredTaskflowCancelTopic, getTaskflowInputTopic } from "../mqttTopicConfig";
import { scopeWorkflowDagProjectNames } from "../remoteProjectNamespace";
import { broadcastWorkflowProgress, normalizeError, type IpcDebugLog } from "./utils";

interface ActiveTaskflowRun {
  auth: RpaasAuthSession;
  executionId: string;
  applicationId: string;
  applicationName: string;
  dag: WorkflowDag;
  statusTopic: string;
  aid?: string;
  startedAt: string;
  cancelRequestId?: string;
  cancelRequestedAt?: string;
  cancelTopic?: string;
}

interface StartTaskflowRunInput {
  auth: RpaasAuthSession;
  executionId: string;
  applicationId: string;
  applicationName: string;
  runtime: Record<string, unknown>;
  mode: ExecuteWorkflowInput["mode"];
  dag: WorkflowDag;
  taskflowYaml: string;
  inputVariables: Record<string, unknown>;
  debugData?: Record<string, unknown>;
}

const activeTaskflowRuns = new Map<string, ActiveTaskflowRun>();
let unsubscribeMqttMessage: (() => void) | null = null;

export const registerWorkflowIpcHandlers = (debugLog: IpcDebugLog): void => {
  if (!unsubscribeMqttMessage) {
    unsubscribeMqttMessage = mqttService.onMessage((event) => {
      handleTaskflowStatusMessage(event, debugLog);
    });
  }

  ipcMain.handle(IPC_CHANNELS.workflow.execute, async (_event, input: ExecuteWorkflowInput) => {
    try {
      const application = applicationRepository.getById(input.applicationId, _event.auth);
      if (!application) {
        return fail("应用不存在", "NOT_FOUND");
      }

      const dag = input.dag ?? application.dag;
      const nodeDefinitions = nodeDefinitionRepository.list();
      const validation = validateWorkflowDag(dag, { nodeDefinitions });
      if (!validation.valid) {
        const messages = validation.issues
          .filter((issue) => issue.severity === "error")
          .map((issue) => issue.message)
          .join("; ");
        return fail(messages || "DAG 校验失败", "VALIDATION_ERROR", validation.issues);
      }

      const executionId = randomUUID();
      const taskflowYaml = generateTaskflowYaml(scopeWorkflowDagProjectNames(_event.auth, dag), {
        name: application.name,
        executionId,
        nodeDefinitions,
      });
      const result = await startTaskflowRun({
        auth: _event.auth,
        executionId,
        applicationId: application.id,
        applicationName: application.name,
        runtime: application.runtime,
        mode: input.mode,
        dag,
        taskflowYaml,
        inputVariables: input.inputVariables ?? {},
      });

      debugLog("工作流已通过 MQTT 发布 taskflow YAML", {
        channel: IPC_CHANNELS.workflow.execute,
        applicationId: input.applicationId,
        executionId: result.executionId,
        topic: result.topic,
        statusTopic: result.statusTopic,
        dagSource: input.dag ? "request" : "saved",
      });
      return ok({ executionId: result.executionId });
    } catch (error) {
      debugLog("工作流 MQTT 下发失败", {
        channel: IPC_CHANNELS.workflow.execute,
        applicationId: input.applicationId,
        error,
      });
      return fail(normalizeError(error, "工作流 MQTT 下发失败"), "MQTT_ERROR", error);
    }
  });

  ipcMain.handle(IPC_CHANNELS.workflow.executeNode, async (_event, input: ExecuteWorkflowNodeInput) => {
    try {
      const application = applicationRepository.getById(input.applicationId, _event.auth);
      if (!application) {
        return fail("应用不存在", "NOT_FOUND");
      }

      const targetNode = input.dag.nodes.find((node) => node.id === input.nodeId);
      if (!targetNode) {
        return fail("单节点调测目标节点不存在", "NOT_FOUND");
      }

      const nodeDefinitions = nodeDefinitionRepository.list();
      let debugDag: WorkflowDag;
      try {
        // 单节点调测不依赖原画布连线：只抽取目标节点并构造临时 start/end。
        debugDag = buildSingleNodeDebugDag(input.dag, input.nodeId);
      } catch (error) {
        return fail(normalizeError(error, "单节点调测参数校验失败"), "VALIDATION_ERROR", error);
      }
      const validation = validateWorkflowDag(debugDag, { nodeDefinitions });
      if (!validation.valid) {
        const messages = validation.issues
          .filter((issue) => issue.severity === "error")
          .map((issue) => issue.message)
          .join("; ");
        return fail(messages || "单节点调测 DAG 校验失败", "VALIDATION_ERROR", validation.issues);
      }

      const executionId = randomUUID();
      const taskflowYaml = generateTaskflowYaml(scopeWorkflowDagProjectNames(_event.auth, debugDag), {
        name: `${application.name}-单节点调测-${targetNode.displayName}`,
        executionId,
        nodeDefinitions,
      });
      const result = await startTaskflowRun({
        auth: _event.auth,
        executionId,
        applicationId: application.id,
        applicationName: application.name,
        runtime: application.runtime,
        mode: input.mode,
        dag: debugDag,
        taskflowYaml,
        inputVariables: input.inputVariables ?? {},
        debugData: {
          debugKind: "single_node",
          nodeId: targetNode.id,
          nodeLabel: targetNode.displayName,
          nodeType: targetNode.type,
        },
      });

      debugLog("单节点调测已通过 MQTT 发布 taskflow YAML", {
        channel: IPC_CHANNELS.workflow.executeNode,
        applicationId: input.applicationId,
        nodeId: input.nodeId,
        executionId: result.executionId,
        topic: result.topic,
        statusTopic: result.statusTopic,
      });
      return ok({ executionId: result.executionId });
    } catch (error) {
      debugLog("单节点调测 MQTT 下发失败", {
        channel: IPC_CHANNELS.workflow.executeNode,
        applicationId: input.applicationId,
        nodeId: input.nodeId,
        error,
      });
      return fail(normalizeError(error, "单节点调测 MQTT 下发失败"), "MQTT_ERROR", error);
    }
  });

  ipcMain.handle(IPC_CHANNELS.workflow.stop, async (_event, input: StopWorkflowInput) => {
    const requestedAt = new Date().toISOString();
    try {
      const activeRun = activeTaskflowRuns.get(input.executionId);
      if (!activeRun) {
        return fail("当前执行已结束或未被客户端跟踪，未发送取消请求", "NOT_FOUND");
      }
      if (!executionRepository.getById(input.executionId, _event.auth)) {
        return fail("执行记录不存在", "NOT_FOUND");
      }

      if (activeRun.cancelRequestId) {
        broadcastWorkflowProgress({
          executionId: input.executionId,
          timestamp: requestedAt,
          type: "log",
          data: {
            message: "取消请求已发送，等待 executor 回传终态",
            cancelState: "REQUESTED",
            requestId: activeRun.cancelRequestId,
            topic: activeRun.cancelTopic,
          },
        }, activeRun.auth);
        return ok(undefined);
      }

      const requestId = randomUUID();
      const cancelTopic = buildConfiguredTaskflowCancelTopic(activeRun.executionId);
      const payload = JSON.stringify({
        type: "cancel_taskflow",
        requestId,
        app_execution_id: activeRun.executionId,
        appExecutionId: activeRun.executionId,
        reason: "client stop requested",
        requestedAt,
      });

      await mqttService.publishMessage({
        topic: cancelTopic,
        payload,
        qos: 1,
        data: {
          requestId,
          requestType: "cancel_taskflow",
          executionId: activeRun.executionId,
          applicationId: activeRun.applicationId,
        },
      }, activeRun.auth);

      activeRun.cancelRequestId = requestId;
      activeRun.cancelRequestedAt = requestedAt;
      activeRun.cancelTopic = cancelTopic;

      executionRepository.appendEvent({
        executionId: activeRun.executionId,
        eventType: "taskflow_cancel_requested",
        timestamp: requestedAt,
        status: "running",
        level: "info",
        message: "Taskflow cancel request published",
        payload: {
          topic: cancelTopic,
          requestId,
          appExecutionId: activeRun.executionId,
          qos: 1,
        },
      });

      broadcastWorkflowProgress({
        executionId: input.executionId,
        timestamp: requestedAt,
        type: "log",
        data: {
          message: "已向 executor 发送取消请求，等待真实停止回传",
          cancelState: "REQUESTED",
          requestId,
          topic: cancelTopic,
        },
      }, activeRun.auth);
      debugLog("工作流取消请求已通过 MQTT 发布", {
        channel: IPC_CHANNELS.workflow.stop,
        executionId: input.executionId,
        requestId,
        topic: cancelTopic,
      });
      return ok(undefined);
    } catch (error) {
      debugLog("停止工作流失败", { channel: IPC_CHANNELS.workflow.stop, executionId: input.executionId, error });
      return fail(normalizeError(error, "停止工作流失败"), "EXECUTION_ERROR", error);
    }
  });
};

const startTaskflowRun = async (input: StartTaskflowRunInput): Promise<{
  executionId: string;
  topic: string;
  statusTopic: string;
}> => {
  const createdAt = new Date().toISOString();
  const statusSubscription = buildTaskflowStatusTopic(input.runtime);

  const initialExecution = createInitialExecutionRecord({
    auth: input.auth,
    executionId: input.executionId,
    applicationId: input.applicationId,
    applicationName: input.applicationName,
    mode: input.mode,
    dag: input.dag,
    inputVariables: input.inputVariables,
    createdAt,
  });
  executionRepository.upsertExecution(initialExecution, input.taskflowYaml);
  executionRepository.initializeNodeResults(initialExecution);

  await mqttService.subscribe(statusSubscription.topic);
  activeTaskflowRuns.set(input.executionId, {
    auth: input.auth,
    executionId: input.executionId,
    applicationId: input.applicationId,
    applicationName: input.applicationName,
    dag: input.dag,
    statusTopic: statusSubscription.topic,
    aid: statusSubscription.aid,
    startedAt: createdAt,
  });

  const inputTopic = getTaskflowInputTopic();
  const mqttEvent = await mqttService.publishTaskflowYaml({
    topic: inputTopic,
    yaml: input.taskflowYaml,
    applicationId: input.applicationId,
    applicationName: input.applicationName,
  }, input.auth);
  const publishedTopic = mqttEvent.topic ?? inputTopic;

  const progressEvent: ProgressEvent = {
    executionId: input.executionId,
    timestamp: createdAt,
    type: "execution_started",
    data: {
      applicationId: input.applicationId,
      applicationName: input.applicationName,
      mode: input.mode,
      topic: publishedTopic,
      statusTopic: statusSubscription.topic,
      aid: statusSubscription.aid,
      transport: "mqtt",
      ...input.debugData,
    },
  };
  broadcastWorkflowProgress(progressEvent, input.auth);

  return {
    executionId: input.executionId,
    topic: publishedTopic,
    statusTopic: statusSubscription.topic,
  };
};

const createInitialExecutionRecord = (input: {
  auth: RpaasAuthSession;
  executionId: string;
  applicationId: string;
  applicationName: string;
  mode: ExecuteWorkflowInput["mode"];
  dag: ExecutionRecord["dagSnapshot"];
  inputVariables: Record<string, unknown>;
  createdAt: string;
}): ExecutionRecord => ({
  id: input.executionId,
  applicationId: input.applicationId,
  applicationName: input.applicationName,
  mode: input.mode,
  dagSnapshot: input.dag,
  inputVariables: input.inputVariables,
  status: "running",
  startedAt: input.createdAt,
  finishedAt: null,
  durationMs: null,
  errorMessage: null,
  errorNodeId: null,
  triggeredBy: "manual",
  tenantId: input.auth.tenantId,
  projectId: input.auth.projectId,
  createdAt: input.createdAt,
});

const handleTaskflowStatusMessage = (event: MqttEvent, debugLog: IpcDebugLog): void => {
  const parsed = parseTaskflowStatusEvent(event);
  if (!parsed || !event.topic) {
    return;
  }

  const runs = findMatchingRuns(event.topic, parsed);
  for (const run of runs) {
    applyTaskflowStatus(run, parsed, event, debugLog);
  }
};

const findMatchingRuns = (topic: string, parsed: ParsedTaskflowStatus): ActiveTaskflowRun[] => {
  const directMatches = [...activeTaskflowRuns.values()].filter((run) => {
    if (!topicMatches(run.statusTopic, topic)) {
      return false;
    }
    if (run.aid && parsed.aid && run.aid !== parsed.aid) {
      return false;
    }
    if (parsed.applicationId && parsed.applicationId !== run.applicationId) {
      return false;
    }
    if (
      parsed.appExecutionId &&
      parsed.appExecutionId !== run.applicationId &&
      parsed.appExecutionId !== run.executionId
    ) {
      return false;
    }
    return true;
  });

  if (directMatches.length > 0) {
    return directMatches;
  }

  const activeRuns = [...activeTaskflowRuns.values()].filter((run) => topicMatches(run.statusTopic, topic));
  return activeRuns.length === 1 ? activeRuns : [];
};

const applyTaskflowStatus = (
  run: ActiveTaskflowRun,
  parsed: ParsedTaskflowStatus,
  event: MqttEvent,
  debugLog: IpcDebugLog,
): void => {
  executionRepository.appendEvent({
    executionId: run.executionId,
    eventType: "taskflow_status",
    timestamp: parsed.timestamp,
    status: parsed.taskState ?? parsed.executionStatus,
    level:
      parsed.executionStatus === "failed" || parsed.executionStatus === "timeout"
        ? "error"
        : parsed.executionStatus === "stop_unconfirmed"
          ? "warn"
          : "info",
    message: event.topic,
    payload: {
      topic: event.topic,
      payload: event.payload,
      parsed: parsed.raw,
    },
  });

  for (const subTask of parsed.subTasks) {
    applySubTaskStatus(run, subTask, parsed, event, debugLog);
  }

  // executor 的节点事件会同时带 task_state=OVER/ERROR 和 sub_task。
  // 只有没有 sub_task 的全局状态（execution_started / execution_finished / execution_error）
  // 才能更新整条执行记录，避免中间节点成功时误判为整个 workflow 已结束并退订后续状态。
  if (parsed.executionStatus && parsed.subTasks.length === 0) {
    finishOrUpdateExecution(run, parsed.executionStatus, parsed.timestamp, undefined, undefined, parsed);
  }
};

const applySubTaskStatus = (
  run: ActiveTaskflowRun,
  subTask: ParsedTaskflowSubTask,
  parsed: ParsedTaskflowStatus,
  event: MqttEvent,
  debugLog: IpcDebugLog,
): void => {
  const node = resolveStatusNode(run.dag, subTask);
  if (!node) {
    debugLog("taskflow status 未匹配到本地节点", {
      executionId: run.executionId,
      topic: event.topic,
      nodeId: subTask.nodeId,
      nodeName: subTask.nodeName,
      state: subTask.state,
    });
    return;
  }

  executionRepository.appendEvent({
    executionId: run.executionId,
    eventType: "taskflow_sub_task",
    nodeId: node.id,
    timestamp: subTask.startedAt ?? subTask.finishedAt ?? parsed.timestamp,
    status: subTask.state ?? subTask.nodeStatus,
    level: subTask.progressType === "node_error" ? "error" : "info",
    message: subTask.nodeName ?? subTask.nodeId ?? node.displayName,
    payload: {
      topic: event.topic,
      subTask: subTask.raw,
    },
  });

  if (subTask.nodeStatus) {
    const error =
      subTask.progressType === "node_error"
        ? {
            type: subTask.nodeStatus === "timeout" ? "TimeoutError" : "TaskflowNodeError",
            message: subTask.errorMessage ?? "节点执行失败",
            traceback: "",
          }
        : null;

    executionRepository.applyNodeStatus({
      executionId: run.executionId,
      nodeId: node.id,
      nodeType: node.type,
      nodeLabel: node.displayName,
      status: subTask.nodeStatus,
      inputs: node.params,
      outputs: {
        ...subTask.outputs,
        raw_sub_task: subTask.raw,
      },
      error,
      startedAt: subTask.progressType === "node_start" ? subTask.startedAt ?? parsed.timestamp : undefined,
      finishedAt:
        subTask.progressType === "node_end" || subTask.progressType === "node_error"
          ? subTask.finishedAt ?? parsed.timestamp
          : undefined,
      durationMs: subTask.durationMs,
    });
  }

  const progressEvent = toProgressEvent(run.executionId, node, subTask, parsed);
  broadcastWorkflowProgress(progressEvent, run.auth);

  if (subTask.nodeStatus === "failed" || subTask.nodeStatus === "timeout") {
    finishOrUpdateExecution(
      run,
      subTask.nodeStatus === "timeout" ? "timeout" : "failed",
      subTask.finishedAt ?? parsed.timestamp,
      node.id,
      subTask.errorMessage,
    );
  }
};

const toProgressEvent = (
  executionId: string,
  node: WorkflowNode,
  subTask: ParsedTaskflowSubTask,
  parsed: ParsedTaskflowStatus,
): ProgressEvent => ({
  executionId,
  timestamp: subTask.startedAt ?? subTask.finishedAt ?? parsed.timestamp,
  type: subTask.progressType,
  nodeId: node.id,
  data: {
    nodeLabel: node.displayName,
    nodeType: node.type,
    state: subTask.state,
    status: subTask.nodeStatus,
    outputs: Object.keys(subTask.outputs),
    error: subTask.errorMessage,
    raw: subTask.raw,
  },
});

const finishOrUpdateExecution = (
  run: ActiveTaskflowRun,
  status: ExecutionStatus,
  timestamp: string,
  errorNodeId?: string,
  errorMessage?: string,
  parsedStatus?: ParsedTaskflowStatus,
): void => {
  const wasActive = activeTaskflowRuns.has(run.executionId);
  executionRepository.updateStatus({
    executionId: run.executionId,
    status,
    finishedAt: isTerminalExecutionStatus(status) ? timestamp : null,
    errorNodeId: errorNodeId ?? null,
    errorMessage: errorMessage ?? null,
  });

  if (!isTerminalExecutionStatus(status) || !wasActive) {
    return;
  }

  const progressType =
    status === "stop_unconfirmed"
      ? "execution_stop_unconfirmed"
      : status === "stopped"
        ? "execution_stopped"
        : "execution_complete";
  broadcastWorkflowProgress({
    executionId: run.executionId,
    timestamp,
    type: progressType,
    data: {
      status,
      errorNodeId,
      error: errorMessage,
      stopState: parsedStatus?.stopState,
      robotStopConfirmed: parsedStatus?.robotStopConfirmed,
      raw: parsedStatus?.raw,
    },
  }, run.auth);
  activeTaskflowRuns.delete(run.executionId);
  void unsubscribeStatusTopicIfUnused(run.statusTopic);
};

const unsubscribeStatusTopicIfUnused = async (topic: string): Promise<void> => {
  const stillUsed = [...activeTaskflowRuns.values()].some((run) => run.statusTopic === topic);
  if (!stillUsed) {
    await mqttService.unsubscribe(topic);
  }
};
