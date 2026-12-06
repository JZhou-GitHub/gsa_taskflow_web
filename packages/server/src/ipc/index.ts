import { IPC_CHANNELS } from "@geniestudio/shared";
import { mqttService } from "../mqttService";
import { pointRecordingPreviewService } from "../pointRecordingPreviewService";
import { qrMappingCaptureService } from "../qrMappingCaptureService";
import { broadcastEvent } from "../eventBroadcaster";
import { registerDatabaseIpcHandlers } from "./database.ipc";
import { registerDesktopIpcHandlers } from "./desktop.ipc";
import { registerExecutionIpcHandlers } from "./execution.ipc";
import { registerMqttIpcHandlers } from "./mqtt.ipc";
import { registerNodeDefinitionIpcHandlers } from "./node-definitions.ipc";
import { registerPointRecordingIpcHandlers } from "./point-recording.ipc";
import { registerQrMappingIpcHandlers } from "./qr-mapping.ipc";
import { registerRobotIpcHandlers } from "./robot.ipc";
import { registerWorkflowIpcHandlers } from "./workflow.ipc";

let registered = false;

const debugLog = (message: string, details?: unknown): void => {
  if (process.env.NODE_ENV !== "production") {
    console.debug(`[RPC] ${message}`, details ?? "");
  }
};

export const registerAllHandlers = (): void => {
  if (registered) {
    debugLog("处理器已注册，跳过重复注册");
    return;
  }

  // 服务端统一托管事件广播，通过 WebSocket 广播给前端客户端
  mqttService.setEventSink((mqttEvent, scope) => {
    broadcastEvent(IPC_CHANNELS.mqtt.events, mqttEvent, scope);
  });

  qrMappingCaptureService.setFrameSink((frameEvent) => {
    broadcastEvent(
      IPC_CHANNELS.qrMapping.cameraCaptureFrame,
      frameEvent,
      qrMappingCaptureService.getActiveScope(),
    );
  });

  pointRecordingPreviewService.setFrameSink((frameEvent) => {
    broadcastEvent(
      IPC_CHANNELS.pointRecording.cameraPreviewFrame,
      frameEvent,
      pointRecordingPreviewService.getActiveScope(),
    );
  });

  registerDesktopIpcHandlers(debugLog);
  registerDatabaseIpcHandlers(debugLog);
  registerNodeDefinitionIpcHandlers(debugLog);
  registerQrMappingIpcHandlers(debugLog);
  registerPointRecordingIpcHandlers(debugLog);
  registerRobotIpcHandlers(debugLog);
  registerMqttIpcHandlers(debugLog);
  registerWorkflowIpcHandlers(debugLog);
  registerExecutionIpcHandlers(debugLog);

  registered = true;
  debugLog("所有 RPC 处理器注册完成");
};
