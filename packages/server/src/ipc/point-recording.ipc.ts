import { ipcMain } from "../ipcShim";
import {
  fail,
  IPC_CHANNELS,
  ok,
  type PointRecordingDeletePointInput,
  type PointRecordingSaveInitialPhotoPointInput,
  type PointRecordingSaveTargetPointInput,
  type PointRecordingStartCameraPreviewInput,
  type PointRecordingStopCameraPreviewInput,
  type PointRecordingSubmitInput,
} from "@geniestudio/shared";
import { pointRecordingPreviewService } from "../pointRecordingPreviewService";
import { pointRecordingRemoteMqttService } from "../pointRecordingRemoteMqttService";
import { normalizeError, type IpcDebugLog } from "./utils";
import { presentProjectPayload, scopeProjectInput } from "../remoteProjectNamespace";

export const registerPointRecordingIpcHandlers = (debugLog: IpcDebugLog): void => {
  ipcMainHandleStartCameraPreview(debugLog);
  ipcMainHandleStopCameraPreview(debugLog);
  ipcMainHandleSaveTargetPoint(debugLog);
  ipcMainHandleSaveInitialPhotoPoint(debugLog);
  ipcMainHandleDeleteTargetPoint(debugLog);
  ipcMainHandleDeleteInitialPhotoPoint(debugLog);
  ipcMainHandleSubmitRecording(debugLog);
};

const ipcMainHandleStartCameraPreview = (debugLog: IpcDebugLog): void => {
  ipcMain.handle(
    IPC_CHANNELS.pointRecording.startCameraPreview,
    async (_event, input: PointRecordingStartCameraPreviewInput) => {
      try {
        const result = await pointRecordingPreviewService.start(input, _event.auth);
        debugLog("点位录制相机预览启动完成", {
          channel: IPC_CHANNELS.pointRecording.startCameraPreview,
          sessionId: result.sessionId,
          frameTopic: result.frameTopic,
        });
        return ok(result);
      } catch (error) {
        debugLog("点位录制相机预览启动失败", {
          channel: IPC_CHANNELS.pointRecording.startCameraPreview,
          error,
        });
        return fail(normalizeError(error, "点位录制相机预览启动失败"), "IPC_ERROR", error);
      }
    },
  );
};

const ipcMainHandleStopCameraPreview = (debugLog: IpcDebugLog): void => {
  ipcMain.handle(
    IPC_CHANNELS.pointRecording.stopCameraPreview,
    async (_event, input: PointRecordingStopCameraPreviewInput) => {
      try {
        const result = await pointRecordingPreviewService.stop(input, _event.auth);
        debugLog("点位录制相机预览停止完成", {
          channel: IPC_CHANNELS.pointRecording.stopCameraPreview,
          sessionId: result.sessionId,
          framesPublished: result.framesPublished,
        });
        return ok(result);
      } catch (error) {
        debugLog("点位录制相机预览停止失败", {
          channel: IPC_CHANNELS.pointRecording.stopCameraPreview,
          error,
        });
        return fail(normalizeError(error, "点位录制相机预览停止失败"), "IPC_ERROR", error);
      }
    },
  );
};

const ipcMainHandleSaveTargetPoint = (debugLog: IpcDebugLog): void => {
  ipcMain.handle(
    IPC_CHANNELS.pointRecording.saveTargetPoint,
    async (_event, input: PointRecordingSaveTargetPointInput) => {
      try {
        const result = presentProjectPayload(
          _event.auth,
          await pointRecordingRemoteMqttService.saveTargetPoint(
            scopeProjectInput(_event.auth, input),
          ),
        );
        debugLog("点位录制目标点位远端保存完成", {
          channel: IPC_CHANNELS.pointRecording.saveTargetPoint,
          pointName: result.pointName,
        });
        return ok(result);
      } catch (error) {
        debugLog("点位录制目标点位远端保存失败", {
          channel: IPC_CHANNELS.pointRecording.saveTargetPoint,
          error,
        });
        return fail(normalizeError(error, "点位录制目标点位远端保存失败"), "IPC_ERROR", error);
      }
    },
  );
};

const ipcMainHandleSaveInitialPhotoPoint = (debugLog: IpcDebugLog): void => {
  ipcMain.handle(
    IPC_CHANNELS.pointRecording.saveInitialPhotoPoint,
    async (_event, input: PointRecordingSaveInitialPhotoPointInput) => {
      try {
        const result = presentProjectPayload(
          _event.auth,
          await pointRecordingRemoteMqttService.saveInitialPhotoPoint(
            scopeProjectInput(_event.auth, input),
          ),
        );
        debugLog("点位录制初始拍照点位远端保存完成", {
          channel: IPC_CHANNELS.pointRecording.saveInitialPhotoPoint,
          pointName: result.pointName,
        });
        return ok(result);
      } catch (error) {
        debugLog("点位录制初始拍照点位远端保存失败", {
          channel: IPC_CHANNELS.pointRecording.saveInitialPhotoPoint,
          error,
        });
        return fail(
          normalizeError(error, "点位录制初始拍照点位远端保存失败"),
          "IPC_ERROR",
          error,
        );
      }
    },
  );
};

const ipcMainHandleDeleteTargetPoint = (debugLog: IpcDebugLog): void => {
  ipcMain.handle(
    IPC_CHANNELS.pointRecording.deleteTargetPoint,
    async (_event, input: PointRecordingDeletePointInput) => {
      try {
        const result = presentProjectPayload(
          _event.auth,
          await pointRecordingRemoteMqttService.deleteTargetPoint(
            scopeProjectInput(_event.auth, input),
          ),
        );
        debugLog("点位录制目标点位远端删除完成", {
          channel: IPC_CHANNELS.pointRecording.deleteTargetPoint,
          pointName: result.pointName,
        });
        return ok(result);
      } catch (error) {
        debugLog("点位录制目标点位远端删除失败", {
          channel: IPC_CHANNELS.pointRecording.deleteTargetPoint,
          error,
        });
        return fail(normalizeError(error, "点位录制目标点位远端删除失败"), "IPC_ERROR", error);
      }
    },
  );
};

const ipcMainHandleDeleteInitialPhotoPoint = (debugLog: IpcDebugLog): void => {
  ipcMain.handle(
    IPC_CHANNELS.pointRecording.deleteInitialPhotoPoint,
    async (_event, input: PointRecordingDeletePointInput) => {
      try {
        const result = presentProjectPayload(
          _event.auth,
          await pointRecordingRemoteMqttService.deleteInitialPhotoPoint(
            scopeProjectInput(_event.auth, input),
          ),
        );
        debugLog("点位录制初始拍照点位远端删除完成", {
          channel: IPC_CHANNELS.pointRecording.deleteInitialPhotoPoint,
          pointName: result.pointName,
        });
        return ok(result);
      } catch (error) {
        debugLog("点位录制初始拍照点位远端删除失败", {
          channel: IPC_CHANNELS.pointRecording.deleteInitialPhotoPoint,
          error,
        });
        return fail(
          normalizeError(error, "点位录制初始拍照点位远端删除失败"),
          "IPC_ERROR",
          error,
        );
      }
    },
  );
};

const ipcMainHandleSubmitRecording = (debugLog: IpcDebugLog): void => {
  ipcMain.handle(
    IPC_CHANNELS.pointRecording.submitRecording,
    async (_event, input: PointRecordingSubmitInput) => {
      try {
        const result = presentProjectPayload(
          _event.auth,
          await pointRecordingRemoteMqttService.submitRecording(
            scopeProjectInput(_event.auth, input),
          ),
        );
        debugLog("点位录制远端提交完成", {
          channel: IPC_CHANNELS.pointRecording.submitRecording,
          targetPointCount: result.targetPointCount,
          initialPhotoPointCount: result.initialPhotoPointCount,
        });
        return ok(result);
      } catch (error) {
        debugLog("点位录制远端提交失败", {
          channel: IPC_CHANNELS.pointRecording.submitRecording,
          error,
        });
        return fail(normalizeError(error, "点位录制远端提交失败"), "IPC_ERROR", error);
      }
    },
  );
};
