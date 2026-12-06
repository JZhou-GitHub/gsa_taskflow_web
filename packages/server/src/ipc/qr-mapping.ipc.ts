import { ipcMain } from "../ipcShim";
import {
  fail,
  IPC_CHANNELS,
  ok,
  type QrMappingBuildMapInput,
  type QrMappingDeleteMapInput,
  type QrMappingPcdPreviewInput,
  type QrMappingProjectListInput,
  type QrMappingProjectPathInput,
  type QrMappingProjectSnapshotInput,
  type QrMappingStartCameraCaptureInput,
  type QrMappingStopCameraCaptureInput,
} from "@geniestudio/shared";
import { qrMappingCaptureService } from "../qrMappingCaptureService";
import { qrMappingRemoteMqttService } from "../qrMappingRemoteMqttService";
import { normalizeError, type IpcDebugLog } from "./utils";
import {
  fromRemoteProjectName,
  presentProjectPayload,
  scopeProjectInput,
} from "../remoteProjectNamespace";

export const registerQrMappingIpcHandlers = (debugLog: IpcDebugLog): void => {
  ipcMainHandleBuildMap(debugLog);
  ipcMainHandleListMaps(debugLog);
  ipcMainHandleDeleteMap(debugLog);
  ipcMainHandleReadMapPcdPreview(debugLog);
  ipcMainHandleStartCameraCapture(debugLog);
  ipcMainHandleStopCameraCapture(debugLog);
  ipcMainHandleGetProjectPath(debugLog);
  ipcMainHandleGetProjectSnapshot(debugLog);
  ipcMainHandleListProjects(debugLog);
};

const ipcMainHandleBuildMap = (debugLog: IpcDebugLog): void => {
  ipcMain.handle(
    IPC_CHANNELS.qrMapping.buildMap,
    async (_event, input: QrMappingBuildMapInput) => {
      try {
        const record = presentProjectPayload(
          _event.auth,
          await qrMappingRemoteMqttService.buildMap(scopeProjectInput(_event.auth, input)),
        );
        debugLog("二维码建图 SDK 执行完成", {
          channel: IPC_CHANNELS.qrMapping.buildMap,
          mapName: record.mapName,
          mapYmlPath: record.mapYmlPath,
        });
        return ok(record);
      } catch (error) {
        debugLog("二维码建图 SDK 执行失败", {
          channel: IPC_CHANNELS.qrMapping.buildMap,
          error,
        });
        return fail(normalizeError(error, "二维码建图 SDK 执行失败"), "IPC_ERROR", error);
      }
    },
  );
};

const ipcMainHandleListProjects = (debugLog: IpcDebugLog): void => {
  ipcMain.handle(
    IPC_CHANNELS.qrMapping.listProjects,
    async (_event, input: QrMappingProjectListInput) => {
      try {
        const result = await qrMappingRemoteMqttService.listProjects(input);
        const projects = result.projects.flatMap((record) => {
          const projectName = fromRemoteProjectName(_event.auth, record.projectName);
          return projectName === null ? [] : [{ ...record, projectName }];
        });
        debugLog("二维码项目列表读取完成", {
          channel: IPC_CHANNELS.qrMapping.listProjects,
          count: projects.length,
        });
        return ok({ ...result, projects, projectCount: projects.length });
      } catch (error) {
        debugLog("二维码项目列表读取失败", {
          channel: IPC_CHANNELS.qrMapping.listProjects,
          error,
        });
        return fail(normalizeError(error, "二维码项目列表读取失败"), "IPC_ERROR", error);
      }
    },
  );
};

const ipcMainHandleListMaps = (debugLog: IpcDebugLog): void => {
  ipcMain.handle(
    IPC_CHANNELS.qrMapping.listMaps,
    async (_event, input: QrMappingProjectPathInput) => {
      try {
        const snapshot = await qrMappingRemoteMqttService.getProjectSnapshot({
          ...scopeProjectInput(_event.auth, input),
          imageLimit: 1,
        });
        const maps = snapshot.maps.map((record) => presentProjectPayload(_event.auth, record));
        debugLog("二维码建图列表读取完成", {
          channel: IPC_CHANNELS.qrMapping.listMaps,
          count: maps.length,
        });
        return ok(maps);
      } catch (error) {
        debugLog("二维码建图列表读取失败", {
          channel: IPC_CHANNELS.qrMapping.listMaps,
          error,
        });
        return fail(normalizeError(error, "二维码建图列表读取失败"), "IPC_ERROR", error);
      }
    },
  );
};

const ipcMainHandleDeleteMap = (debugLog: IpcDebugLog): void => {
  ipcMain.handle(
    IPC_CHANNELS.qrMapping.deleteMap,
    async (_event, input: QrMappingDeleteMapInput) => {
      try {
        const result = await qrMappingRemoteMqttService.deleteMap(
          scopeProjectInput(_event.auth, input),
        );
        debugLog("二维码建图删除完成", {
          channel: IPC_CHANNELS.qrMapping.deleteMap,
          mapName: result.mapName,
          count: result.deletedPaths.length,
        });
        return ok(result);
      } catch (error) {
        debugLog("二维码建图删除失败", {
          channel: IPC_CHANNELS.qrMapping.deleteMap,
          error,
        });
        return fail(normalizeError(error, "二维码建图删除失败"), "IPC_ERROR", error);
      }
    },
  );
};

const ipcMainHandleReadMapPcdPreview = (debugLog: IpcDebugLog): void => {
  ipcMain.handle(
    IPC_CHANNELS.qrMapping.readMapPcdPreview,
    async (_event, input: QrMappingPcdPreviewInput) => {
      try {
        const preview = await qrMappingRemoteMqttService.readMapPcdPreview(
          scopeProjectInput(_event.auth, input),
        );
        debugLog("二维码建图 PCD 预览读取完成", {
          channel: IPC_CHANNELS.qrMapping.readMapPcdPreview,
          mapName: preview.mapName,
          pointCount: preview.pointCount,
        });
        return ok(preview);
      } catch (error) {
        debugLog("二维码建图 PCD 预览读取失败", {
          channel: IPC_CHANNELS.qrMapping.readMapPcdPreview,
          error,
        });
        return fail(normalizeError(error, "二维码建图 PCD 预览读取失败"), "IPC_ERROR", error);
      }
    },
  );
};

const ipcMainHandleStartCameraCapture = (debugLog: IpcDebugLog): void => {
  ipcMain.handle(
    IPC_CHANNELS.qrMapping.startCameraCapture,
    async (_event, input: QrMappingStartCameraCaptureInput) => {
      try {
        const result = await qrMappingCaptureService.start(
          scopeProjectInput(_event.auth, input),
          _event.auth,
        );
        debugLog("二维码建图连续采集启动完成", {
          channel: IPC_CHANNELS.qrMapping.startCameraCapture,
          sessionId: result.sessionId,
          frameTopic: result.frameTopic,
        });
        return ok(result);
      } catch (error) {
        debugLog("二维码建图连续采集启动失败", {
          channel: IPC_CHANNELS.qrMapping.startCameraCapture,
          error,
        });
        return fail(normalizeError(error, "二维码建图连续采集启动失败"), "IPC_ERROR", error);
      }
    },
  );
};

const ipcMainHandleStopCameraCapture = (debugLog: IpcDebugLog): void => {
  ipcMain.handle(
    IPC_CHANNELS.qrMapping.stopCameraCapture,
    async (_event, input: QrMappingStopCameraCaptureInput) => {
      try {
        const result = await qrMappingCaptureService.stop(input, _event.auth);
        debugLog("二维码建图连续采集停止完成", {
          channel: IPC_CHANNELS.qrMapping.stopCameraCapture,
          sessionId: result.sessionId,
          framesSaved: result.framesSaved,
        });
        return ok(result);
      } catch (error) {
        debugLog("二维码建图连续采集停止失败", {
          channel: IPC_CHANNELS.qrMapping.stopCameraCapture,
          error,
        });
        return fail(normalizeError(error, "二维码建图连续采集停止失败"), "IPC_ERROR", error);
      }
    },
  );
};

const ipcMainHandleGetProjectPath = (debugLog: IpcDebugLog): void => {
  ipcMain.handle(
    IPC_CHANNELS.qrMapping.getProjectPath,
    async (_event, input: QrMappingProjectPathInput) => {
      try {
        const paths = presentProjectPayload(
          _event.auth,
          await qrMappingRemoteMqttService.getProjectPath(scopeProjectInput(_event.auth, input)),
        );
        debugLog("二维码建图远端路径读取完成", {
          channel: IPC_CHANNELS.qrMapping.getProjectPath,
          projectRoot: paths.projectRoot,
        });
        return ok(paths);
      } catch (error) {
        debugLog("二维码建图远端路径读取失败", {
          channel: IPC_CHANNELS.qrMapping.getProjectPath,
          error,
        });
        return fail(normalizeError(error, "二维码建图远端路径读取失败"), "IPC_ERROR", error);
      }
    },
  );
};

const ipcMainHandleGetProjectSnapshot = (debugLog: IpcDebugLog): void => {
  ipcMain.handle(
    IPC_CHANNELS.qrMapping.getProjectSnapshot,
    async (_event, input: QrMappingProjectSnapshotInput) => {
      try {
        const snapshot = presentProjectPayload(
          _event.auth,
          await qrMappingRemoteMqttService.getProjectSnapshot(
            scopeProjectInput(_event.auth, input),
          ),
        );
        snapshot.maps = snapshot.maps.map((record) => presentProjectPayload(_event.auth, record));
        debugLog("二维码建图项目快照读取完成", {
          channel: IPC_CHANNELS.qrMapping.getProjectSnapshot,
          projectRoot: snapshot.projectRoot,
          projectStatus: snapshot.projectStatus,
          imageCount: snapshot.imageCount,
          mapCount: snapshot.maps.length,
        });
        return ok(snapshot);
      } catch (error) {
        debugLog("二维码建图项目快照读取失败", {
          channel: IPC_CHANNELS.qrMapping.getProjectSnapshot,
          error,
        });
        return fail(normalizeError(error, "二维码建图项目快照读取失败"), "IPC_ERROR", error);
      }
    },
  );
};
