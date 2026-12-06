import { ipcMain } from "../ipcShim";
import {
  fail,
  IPC_CHANNELS,
  ok,
  type RobotCameraCalibrationInput,
  type RobotCameraFrameInput,
  type RobotGdkRecoveryConfirmInput,
  type RobotHighPrecisionMapInput,
  type RobotIdentityInput,
} from "@geniestudio/shared";
import { robotStateMqttService } from "../robotStateMqttService";
import { normalizeError, type IpcDebugLog } from "./utils";

export const registerRobotIpcHandlers = (debugLog: IpcDebugLog): void => {
  ipcMain.handle(IPC_CHANNELS.robot.getCurrentPose, async () => {
    try {
      const snapshot = await robotStateMqttService.getCurrentPose();
      debugLog("MQTT 当前关节位姿读取完成", {
        channel: IPC_CHANNELS.robot.getCurrentPose,
        jointCount: snapshot.jointCount,
      });
      return ok(snapshot);
    } catch (error) {
      debugLog("MQTT 当前关节位姿读取失败", {
        channel: IPC_CHANNELS.robot.getCurrentPose,
        error,
      });
      return fail(normalizeError(error, "当前关节位姿读取失败"), "GDK_ERROR", error);
    }
  });

  ipcMain.handle(IPC_CHANNELS.robot.getGdkRecoveryState, async () => {
    try {
      const recoveryState = await robotStateMqttService.getGdkRecoveryState();
      debugLog("MQTT GDK 恢复门状态同步完成", {
        channel: IPC_CHANNELS.robot.getGdkRecoveryState,
        required: recoveryState.required,
        state: recoveryState.state,
      });
      return ok(recoveryState);
    } catch (error) {
      debugLog("MQTT GDK 恢复门状态同步失败", {
        channel: IPC_CHANNELS.robot.getGdkRecoveryState,
        error,
      });
      return fail(normalizeError(error, "GDK 恢复门状态同步失败"), "GDK_ERROR", error);
    }
  });

  ipcMain.handle(
    IPC_CHANNELS.robot.confirmGdkRecovery,
    async (_event, input: RobotGdkRecoveryConfirmInput = {}) => {
      try {
        const snapshot = await robotStateMqttService.confirmGdkRecovery(input);
        debugLog("MQTT GDK 恢复确认完成", {
          channel: IPC_CHANNELS.robot.confirmGdkRecovery,
          sampleCount: snapshot.sampleCount,
          confirmed: snapshot.confirmed,
        });
        return ok(snapshot);
      } catch (error) {
        debugLog("MQTT GDK 恢复确认失败", {
          channel: IPC_CHANNELS.robot.confirmGdkRecovery,
          error,
        });
        return fail(normalizeError(error, "GDK 恢复确认失败"), "GDK_ERROR", error);
      }
    },
  );

  ipcMain.handle(IPC_CHANNELS.robot.getRobotIdentity, async (_event, input: RobotIdentityInput = {}) => {
    try {
      const identity = await robotStateMqttService.getRobotIdentity(input);
      debugLog("MQTT 机器人身份读取完成", {
        channel: IPC_CHANNELS.robot.getRobotIdentity,
        robotAid: identity.robotAid,
      });
      return ok(identity);
    } catch (error) {
      debugLog("MQTT 机器人身份读取失败", {
        channel: IPC_CHANNELS.robot.getRobotIdentity,
        error,
      });
      return fail(normalizeError(error, "机器人身份读取失败"), "GDK_ERROR", error);
    }
  });

  ipcMain.handle(IPC_CHANNELS.robot.captureCameraFrame, async (_event, input: RobotCameraFrameInput = {}) => {
    try {
      const frame = await robotStateMqttService.captureCameraFrame(input);
      debugLog("MQTT 相机图像读取完成", {
        channel: IPC_CHANNELS.robot.captureCameraFrame,
        cameraId: frame.cameraId,
        width: frame.width,
        height: frame.height,
      });
      return ok(frame);
    } catch (error) {
      debugLog("MQTT 相机图像读取失败", {
        channel: IPC_CHANNELS.robot.captureCameraFrame,
        error,
      });
      return fail(normalizeError(error, "相机图像读取失败"), "GDK_ERROR", error);
    }
  });

  ipcMain.handle(
    IPC_CHANNELS.robot.getCameraCalibration,
    async (_event, input: RobotCameraCalibrationInput = {}) => {
      try {
        const calibration = await robotStateMqttService.getCameraCalibration(input);
        debugLog("MQTT 相机标定读取完成", {
          channel: IPC_CHANNELS.robot.getCameraCalibration,
          cameraIds: calibration.cameraIds,
          calibrationCount: calibration.calibrations.length,
        });
        return ok(calibration);
      } catch (error) {
        debugLog("MQTT 相机标定读取失败", {
          channel: IPC_CHANNELS.robot.getCameraCalibration,
          error,
        });
        return fail(normalizeError(error, "相机标定读取失败"), "GDK_ERROR", error);
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.robot.getHighPrecisionMaps,
    async (_event, input: RobotHighPrecisionMapInput = {}) => {
      try {
        const snapshot = await robotStateMqttService.getHighPrecisionMaps(input);
        debugLog("MQTT 高精度地图读取完成", {
          channel: IPC_CHANNELS.robot.getHighPrecisionMaps,
          mapCount: snapshot.mapCount,
          selectedMapId: snapshot.selectedMapId,
        });
        return ok(snapshot);
      } catch (error) {
        debugLog("MQTT 高精度地图读取失败", {
          channel: IPC_CHANNELS.robot.getHighPrecisionMaps,
          error,
        });
        return fail(normalizeError(error, "高精度地图读取失败"), "GDK_ERROR", error);
      }
    },
  );
};
