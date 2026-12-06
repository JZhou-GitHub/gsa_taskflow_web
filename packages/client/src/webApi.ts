import {
  IPC_CHANNELS,
  fail,
  ok,
  type AppLanguage,
  type Application,
  type ApplicationQuery,
  type CreateApplicationInput,
  type DesktopInfo,
  type ExecuteWorkflowInput,
  type ExecuteWorkflowNodeInput,
  type ExecutionNodeResult,
  type ExecutionQuery,
  type ExecutionRecord,
  type MqttClientConfig,
  type MqttConnectionOptions,
  type MqttEvent,
  type MqttStatus,
  type Page,
  type PointRecordingCameraPreviewFrameEvent,
  type PointRecordingDeletePointInput,
  type PointRecordingDeletePointResult,
  type PointRecordingSaveInitialPhotoPointInput,
  type PointRecordingSaveInitialPhotoPointResult,
  type PointRecordingSaveTargetPointInput,
  type PointRecordingSaveTargetPointResult,
  type PointRecordingStartCameraPreviewInput,
  type PointRecordingStartCameraPreviewResult,
  type PointRecordingStopCameraPreviewInput,
  type PointRecordingStopCameraPreviewResult,
  type PointRecordingSubmitInput,
  type PointRecordingSubmitResult,
  type ProgressEvent,
  type PublishTaskflowYamlInput,
  type QrMappingBuildMapInput,
  type QrMappingCameraCaptureFrameEvent,
  type QrMappingDeleteMapInput,
  type QrMappingDeleteMapResult,
  type QrMappingMapRecord,
  type QrMappingPcdPreview,
  type QrMappingPcdPreviewInput,
  type QrMappingProjectList,
  type QrMappingProjectListInput,
  type QrMappingProjectPathInput,
  type QrMappingProjectPaths,
  type QrMappingProjectSnapshot,
  type QrMappingProjectSnapshotInput,
  type QrMappingStartCameraCaptureInput,
  type QrMappingStartCameraCaptureResult,
  type QrMappingStopCameraCaptureInput,
  type QrMappingStopCameraCaptureResult,
  type Result,
  type RobotCameraCalibrationInput,
  type RobotCameraCalibrationSnapshot,
  type RobotCameraFrameInput,
  type RobotCameraFrameSnapshot,
  type RobotCurrentPoseSnapshot,
  type RobotGdkRecoveryConfirmInput,
  type RobotGdkRecoveryConfirmationSnapshot,
  type RobotGdkRecoveryState,
  type RobotHighPrecisionMapInput,
  type RobotHighPrecisionMapSnapshot,
  type RobotIdentityInput,
  type RobotIdentitySnapshot,
  type SelectedTaskflowYamlFile,
  type StopWorkflowInput,
  type UpdateApplicationInput,
  type WorkflowNodeDefinition,
} from "@geniestudio/shared";
import {
  apiFetch,
  readApiBody,
  readOrgContext,
  redirectToRpaasLogin,
} from "@/api/client";
import { useAuthStore } from "@/stores/auth";

/**
 * 核心 HTTP RPC 调用
 */
async function rpcCall<T = any>(channel: string, payload?: any): Promise<Result<T>> {
  try {
    const response = await apiFetch("api/rpc", {
      method: "POST",
      body: JSON.stringify({ channel, payload }),
    });

    if (!response.ok) {
      const message = response.status === 401
        ? "登录已失效，请重新登录"
        : `HTTP ${response.status}: ${response.statusText}`;
      return fail(message, "HTTP_ERROR");
    }

    const body = await readApiBody<Result<T>>(response);
    if (!body) {
      return fail("服务端返回了无法解析的响应", "HTTP_ERROR");
    }
    return body as unknown as Result<T>;
  } catch (error) {
    return fail(
      error instanceof Error ? error.message : "网络连接失败，请确认服务端已启动",
      "NETWORK_ERROR",
      error,
    );
  }
}

/**
 * 实时 WebSocket 客户端，用于接收服务端事件流
 */
class WebSocketClient {
  private ws: WebSocket | null = null;
  private listeners = new Map<string, Set<(payload: any) => void>>();
  private reconnectTimer: number | null = null;
  private isExplicitlyClosed = false;

  constructor() {
    // 延迟到首个事件订阅时连接，避免路由鉴权完成前产生匿名 WS。
  }

  private getWsUrl(): string {
    const envWsUrl = import.meta.env.VITE_WS_URL;
    const url = envWsUrl ? new URL(envWsUrl) : new URL("ws", document.baseURI);
    if (!envWsUrl) {
      url.protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    }

    // 浏览器无法为 WebSocket 设置自定义请求头，组织提示通过 query 传递。
    const org = readOrgContext();
    if (org.tenantId) {
      url.searchParams.set("tenantId", org.tenantId);
    }
    if (org.projectId) {
      url.searchParams.set("projectId", org.projectId);
    }
    return url.toString();
  }

  private connect(): void {
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.CONNECTING || this.ws.readyState === WebSocket.OPEN)
    ) {
      return;
    }

    try {
      const url = this.getWsUrl();
      this.ws = new WebSocket(url);

      this.ws.onopen = () => {
        console.debug("[WebSocket] 连接成功:", url);
        if (this.reconnectTimer) {
          window.clearTimeout(this.reconnectTimer);
          this.reconnectTimer = null;
        }
      };

      this.ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.channel) {
            const handlers = this.listeners.get(data.channel);
            if (handlers) {
              for (const handler of handlers) {
                try {
                  handler(data.payload);
                } catch (e) {
                  console.error(`[WebSocket] 处理器执行异常 (${data.channel}):`, e);
                }
              }
            }
          }
        } catch (e) {
          console.error("[WebSocket] 消息解析失败:", e);
        }
      };

      this.ws.onclose = (event) => {
        if (event.code === 4401) {
          this.isExplicitlyClosed = true;
          redirectToRpaasLogin(true);
          return;
        }
        if (event.code === 4403) {
          const auth = useAuthStore();
          void auth.loadSession(true).then(async (session) => {
            if (!session) {
              this.isExplicitlyClosed = true;
              if (auth.sessionStatus === 401) {
                redirectToRpaasLogin(true);
              } else {
                const { router } = await import("@/router");
                await router.replace("/forbidden");
              }
              return;
            }
            this.scheduleReconnect();
          });
          return;
        }
        if (!this.isExplicitlyClosed) {
          this.scheduleReconnect();
        }
      };

      this.ws.onerror = (err) => {
        console.warn("[WebSocket] 连接异常:", err);
      };
    } catch (e) {
      console.warn("[WebSocket] 创建连接失败:", e);
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, 2500);
  }

  on(channel: string, callback: (payload: any) => void): () => void {
    this.connect();
    let handlers = this.listeners.get(channel);
    if (!handlers) {
      handlers = new Set();
      this.listeners.set(channel, handlers);
    }
    handlers.add(callback);

    return () => {
      handlers?.delete(callback);
    };
  }
}

const wsClient = new WebSocketClient();

/**
 * 浏览器端文件选择器实现（替代 Electron 原生对话框）
 */
const selectTaskflowYamlFile = (): Promise<Result<SelectedTaskflowYamlFile | null>> => {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".yaml,.yml";
    input.style.display = "none";
    document.body.appendChild(input);

    let resolved = false;

    const cleanup = () => {
      if (document.body.contains(input)) {
        document.body.removeChild(input);
      }
    };

    input.onchange = async () => {
      resolved = true;
      const file = input.files?.[0];
      if (!file) {
        cleanup();
        resolve(ok(null));
        return;
      }
      try {
        const content = await file.text();
        cleanup();
        resolve(
          ok({
            filePath: file.name,
            fileName: file.name,
            content,
          }),
        );
      } catch (err) {
        cleanup();
        resolve(fail("读取文件失败", "FILE_READ_ERROR", err));
      }
    };

    window.addEventListener(
      "focus",
      () => {
        setTimeout(() => {
          if (!resolved) {
            cleanup();
            resolve(ok(null));
          }
        }, 500);
      },
      { once: true },
    );

    input.click();
  });
};

/**
 * 初始化并挂载所有 Web API 到 window 对象
 */
export function initWebApi(): void {
  // 1. desktopApi
  window.desktopApi = {
    platform: (navigator.userAgent.includes("Win")
      ? "win32"
      : navigator.userAgent.includes("Mac")
        ? "darwin"
        : "linux") as NodeJS.Platform,
    getInfo: () => rpcCall<DesktopInfo>(IPC_CHANNELS.desktop.getInfo),
    setLanguage: (language: AppLanguage) => {
      localStorage.setItem("app_language", language);
      return rpcCall<void>(IPC_CHANNELS.desktop.setLanguage, language);
    },
    selectTaskflowYamlFile,
  };

  // 2. dbApi
  window.dbApi = {
    addApplication: (input: CreateApplicationInput) =>
      rpcCall<string>(IPC_CHANNELS.db.addApplication, input),
    listApplications: (query?: ApplicationQuery) =>
      rpcCall<Page<Application>>(IPC_CHANNELS.db.listApplications, query),
    getApplicationById: (id: string) =>
      rpcCall<Application>(IPC_CHANNELS.db.getApplicationById, id),
    updateApplication: (input: UpdateApplicationInput) =>
      rpcCall<void>(IPC_CHANNELS.db.updateApplication, input),
    deleteApplication: (id: string) =>
      rpcCall<void>(IPC_CHANNELS.db.deleteApplication, id),
  };

  // 3. nodeApi
  window.nodeApi = {
    listNodeDefinitions: () =>
      rpcCall<WorkflowNodeDefinition[]>(IPC_CHANNELS.nodeDefinitions.list),
  };

  // 4. robotApi
  window.robotApi = {
    getCurrentPose: () =>
      rpcCall<RobotCurrentPoseSnapshot>(IPC_CHANNELS.robot.getCurrentPose),
    getGdkRecoveryState: () =>
      rpcCall<RobotGdkRecoveryState>(IPC_CHANNELS.robot.getGdkRecoveryState),
    confirmGdkRecovery: (input?: RobotGdkRecoveryConfirmInput) =>
      rpcCall<RobotGdkRecoveryConfirmationSnapshot>(
        IPC_CHANNELS.robot.confirmGdkRecovery,
        input,
      ),
    getRobotIdentity: (input?: RobotIdentityInput) =>
      rpcCall<RobotIdentitySnapshot>(IPC_CHANNELS.robot.getRobotIdentity, input),
    captureCameraFrame: (input?: RobotCameraFrameInput) =>
      rpcCall<RobotCameraFrameSnapshot>(IPC_CHANNELS.robot.captureCameraFrame, input),
    getCameraCalibration: (input?: RobotCameraCalibrationInput) =>
      rpcCall<RobotCameraCalibrationSnapshot>(
        IPC_CHANNELS.robot.getCameraCalibration,
        input,
      ),
    getHighPrecisionMaps: (input?: RobotHighPrecisionMapInput) =>
      rpcCall<RobotHighPrecisionMapSnapshot>(
        IPC_CHANNELS.robot.getHighPrecisionMaps,
        input,
      ),
  };

  // 5. qrMappingApi
  window.qrMappingApi = {
    buildMap: (input: QrMappingBuildMapInput) =>
      rpcCall<QrMappingMapRecord>(IPC_CHANNELS.qrMapping.buildMap, input),
    listMaps: (input: QrMappingProjectPathInput) =>
      rpcCall<QrMappingMapRecord[]>(IPC_CHANNELS.qrMapping.listMaps, input),
    deleteMap: (input: QrMappingDeleteMapInput) =>
      rpcCall<QrMappingDeleteMapResult>(IPC_CHANNELS.qrMapping.deleteMap, input),
    readMapPcdPreview: (input: QrMappingPcdPreviewInput) =>
      rpcCall<QrMappingPcdPreview>(IPC_CHANNELS.qrMapping.readMapPcdPreview, input),
    startCameraCapture: (input: QrMappingStartCameraCaptureInput) =>
      rpcCall<QrMappingStartCameraCaptureResult>(
        IPC_CHANNELS.qrMapping.startCameraCapture,
        input,
      ),
    stopCameraCapture: (input: QrMappingStopCameraCaptureInput) =>
      rpcCall<QrMappingStopCameraCaptureResult>(
        IPC_CHANNELS.qrMapping.stopCameraCapture,
        input,
      ),
    getProjectPath: (input: QrMappingProjectPathInput) =>
      rpcCall<QrMappingProjectPaths>(IPC_CHANNELS.qrMapping.getProjectPath, input),
    listProjects: (input: QrMappingProjectListInput) =>
      rpcCall<QrMappingProjectList>(IPC_CHANNELS.qrMapping.listProjects, input),
    getProjectSnapshot: (input: QrMappingProjectSnapshotInput) =>
      rpcCall<QrMappingProjectSnapshot>(
        IPC_CHANNELS.qrMapping.getProjectSnapshot,
        input,
      ),
    onCameraCaptureFrame: (callback: (event: QrMappingCameraCaptureFrameEvent) => void) =>
      wsClient.on(IPC_CHANNELS.qrMapping.cameraCaptureFrame, callback),
  };

  // 6. pointRecordingApi
  window.pointRecordingApi = {
    saveTargetPoint: (input: PointRecordingSaveTargetPointInput) =>
      rpcCall<PointRecordingSaveTargetPointResult>(
        IPC_CHANNELS.pointRecording.saveTargetPoint,
        input,
      ),
    saveInitialPhotoPoint: (input: PointRecordingSaveInitialPhotoPointInput) =>
      rpcCall<PointRecordingSaveInitialPhotoPointResult>(
        IPC_CHANNELS.pointRecording.saveInitialPhotoPoint,
        input,
      ),
    deleteTargetPoint: (input: PointRecordingDeletePointInput) =>
      rpcCall<PointRecordingDeletePointResult>(
        IPC_CHANNELS.pointRecording.deleteTargetPoint,
        input,
      ),
    deleteInitialPhotoPoint: (input: PointRecordingDeletePointInput) =>
      rpcCall<PointRecordingDeletePointResult>(
        IPC_CHANNELS.pointRecording.deleteInitialPhotoPoint,
        input,
      ),
    submitRecording: (input: PointRecordingSubmitInput) =>
      rpcCall<PointRecordingSubmitResult>(
        IPC_CHANNELS.pointRecording.submitRecording,
        input,
      ),
    startCameraPreview: (input: PointRecordingStartCameraPreviewInput) =>
      rpcCall<PointRecordingStartCameraPreviewResult>(
        IPC_CHANNELS.pointRecording.startCameraPreview,
        input,
      ),
    stopCameraPreview: (input: PointRecordingStopCameraPreviewInput) =>
      rpcCall<PointRecordingStopCameraPreviewResult>(
        IPC_CHANNELS.pointRecording.stopCameraPreview,
        input,
      ),
    onCameraPreviewFrame: (
      callback: (event: PointRecordingCameraPreviewFrameEvent) => void,
    ) => wsClient.on(IPC_CHANNELS.pointRecording.cameraPreviewFrame, callback),
  };

  // 7. mqttApi
  window.mqttApi = {
    getStatus: () => rpcCall<MqttStatus>(IPC_CHANNELS.mqtt.getStatus),
    getConfig: () => rpcCall<MqttClientConfig>(IPC_CHANNELS.mqtt.getConfig),
    connect: (input: MqttConnectionOptions) =>
      rpcCall<MqttStatus>(IPC_CHANNELS.mqtt.connect, input),
    disconnect: () => rpcCall<MqttStatus>(IPC_CHANNELS.mqtt.disconnect),
    publishTaskflowYaml: (input: PublishTaskflowYamlInput) =>
      rpcCall<MqttEvent>(IPC_CHANNELS.mqtt.publishTaskflowYaml, input),
    onEvent: (callback: (event: MqttEvent) => void) =>
      wsClient.on(IPC_CHANNELS.mqtt.events, callback),
  };

  // 8. workflowApi
  window.workflowApi = {
    execute: (input: ExecuteWorkflowInput) =>
      rpcCall<{ executionId: string }>(IPC_CHANNELS.workflow.execute, input),
    executeNode: (input: ExecuteWorkflowNodeInput) =>
      rpcCall<{ executionId: string }>(IPC_CHANNELS.workflow.executeNode, input),
    stop: (input: StopWorkflowInput) =>
      rpcCall<void>(IPC_CHANNELS.workflow.stop, input),
    onProgress: (callback: (event: ProgressEvent) => void) =>
      wsClient.on(IPC_CHANNELS.workflow.progress, callback),
  };

  // 9. executionApi
  window.executionApi = {
    list: (query?: ExecutionQuery) =>
      rpcCall<Page<ExecutionRecord>>(IPC_CHANNELS.execution.list, query),
    get: (executionId: string) =>
      rpcCall<ExecutionRecord>(IPC_CHANNELS.execution.get, executionId),
    getNodeResults: (executionId: string) =>
      rpcCall<ExecutionNodeResult[]>(IPC_CHANNELS.execution.getNodeResults, executionId),
  };

  console.log("[WebApi] 所有 Web 端 API 门面已挂载至 window。");
}

