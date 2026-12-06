import {
  GSA_PERMISSION_CODES,
  hasGsaPermission,
  IPC_CHANNELS,
  type RpaasAuthSession,
} from "@geniestudio/shared";
import { AuthError } from "./rpaasAuthService";

const values = (group: Record<string, string>): string[] => Object.values(group);

const applicationChannels = new Set([
  ...values(IPC_CHANNELS.db),
  ...values(IPC_CHANNELS.workflow),
  ...values(IPC_CHANNELS.execution),
  IPC_CHANNELS.robot.confirmGdkRecovery,
  IPC_CHANNELS.mqtt.connect,
  IPC_CHANNELS.mqtt.disconnect,
  IPC_CHANNELS.mqtt.publishTaskflowYaml,
]);

const authenticatedChannels = new Set([
  ...values(IPC_CHANNELS.desktop),
  ...values(IPC_CHANNELS.nodeDefinitions),
  IPC_CHANNELS.robot.getCurrentPose,
  IPC_CHANNELS.robot.getGdkRecoveryState,
  IPC_CHANNELS.robot.getRobotIdentity,
  IPC_CHANNELS.robot.captureCameraFrame,
  IPC_CHANNELS.robot.getCameraCalibration,
  IPC_CHANNELS.robot.getHighPrecisionMaps,
  IPC_CHANNELS.mqtt.getStatus,
  IPC_CHANNELS.mqtt.getConfig,
]);

const qrMappingChannels = new Set(values(IPC_CHANNELS.qrMapping));
const pointRecordingChannels = new Set(values(IPC_CHANNELS.pointRecording));

export const authorizeRpc = (channel: string, auth: RpaasAuthSession): void => {
  let permission: string | null | undefined;
  if (authenticatedChannels.has(channel)) {
    permission = null;
  } else if (applicationChannels.has(channel)) {
    permission = GSA_PERMISSION_CODES.applicationView;
  } else if (qrMappingChannels.has(channel)) {
    permission = GSA_PERMISSION_CODES.qrMappingView;
  } else if (pointRecordingChannels.has(channel)) {
    permission = GSA_PERMISSION_CODES.pointRecordingView;
  }

  if (permission === undefined) {
    throw new AuthError(403, `未授权的 RPC 通道: ${channel}`, "FORBIDDEN");
  }
  if (!hasGsaPermission(auth, permission)) {
    throw new AuthError(403, "当前账号没有该功能的访问权限", "FORBIDDEN");
  }
};
