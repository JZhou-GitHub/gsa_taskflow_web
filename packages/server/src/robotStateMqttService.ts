import { randomUUID } from "node:crypto";
import type {
  MqttEvent,
  RobotCameraCalibrationInput,
  RobotCameraCalibrationSnapshot,
  RobotCameraFrameInput,
  RobotCameraFrameSnapshot,
  RobotCurrentPoseSnapshot,
  RobotGdkRecoveryConfirmInput,
  RobotGdkRecoveryConfirmationSnapshot,
  RobotGdkRecoveryPayload,
  RobotGdkRecoveryState,
  RobotHighPrecisionMapInput,
  RobotHighPrecisionMapSnapshot,
  RobotIdentityInput,
  RobotIdentitySnapshot,
} from "@geniestudio/shared";
import { mqttService } from "./mqttService";
import {
  getRobotCameraCalibrationRequestTopic,
  getRobotCameraCalibrationResponseTopic,
  getRobotCameraFrameRequestTopic,
  getRobotCameraFrameResponseTopic,
  getRobotCurrentPoseRequestTopic,
  getRobotCurrentPoseResponseTopic,
  getRobotHighPrecisionMapsRequestTopic,
  getRobotHighPrecisionMapsResponseTopic,
  getRobotIdentityRequestTopic,
  getRobotIdentityResponseTopic,
} from "./mqttTopicConfig";
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_CAMERA_FRAME_TIMEOUT_MS = 20_000;
const DEFAULT_CAMERA_CALIBRATION_TIMEOUT_MS = 20_000;
const DEFAULT_GDK_CAMERA_TIMEOUT_MS = 3_000;
const DEFAULT_GDK_IDENTITY_TIMEOUT_MS = 3_000;
const DEFAULT_HIGH_PRECISION_MAPS_TIMEOUT_MS = 35_000;
const DEFAULT_HIGH_PRECISION_MAPS_GDK_TIMEOUT_MS = 15_000;
const DEFAULT_HIGH_PRECISION_MAPS_PREVIEW_MAX_SIDE = 160;
const DEFAULT_HIGH_PRECISION_MAPS_PREVIEW_TIMEOUT_MS = 3_000;
const DEFAULT_GDK_RECOVERY_CONFIRM_TIMEOUT_MS = 15_000;

type CurrentPoseResponse = {
  type?: unknown;
  requestId?: unknown;
  ok?: unknown;
  executorAid?: unknown;
  data?: unknown;
  error?: unknown;
};

type CameraFrameResponse = CurrentPoseResponse;
type CameraCalibrationResponse = CurrentPoseResponse;
type GdkRecoveryConfirmResponse = CurrentPoseResponse;
type RobotIdentityResponse = CurrentPoseResponse;
type HighPrecisionMapResponse = CurrentPoseResponse;

type CurrentPoseWaiter = {
  promise: Promise<RobotCurrentPoseSnapshot>;
  cancel: () => void;
};

type CameraFrameWaiter = {
  promise: Promise<RobotCameraFrameSnapshot>;
  cancel: () => void;
};

type CameraCalibrationWaiter = {
  promise: Promise<RobotCameraCalibrationSnapshot>;
  cancel: () => void;
};

type GdkRecoveryConfirmWaiter = {
  promise: Promise<RobotGdkRecoveryConfirmationSnapshot>;
  cancel: () => void;
};

type RobotIdentityWaiter = {
  promise: Promise<RobotIdentitySnapshot>;
  cancel: () => void;
};

type HighPrecisionMapWaiter = {
  promise: Promise<RobotHighPrecisionMapSnapshot>;
  cancel: () => void;
};

class RobotStateMqttService {
  async getGdkRecoveryState(): Promise<RobotGdkRecoveryState> {
    // 恢复门查询复用只读位姿请求；这里只同步状态，绝不清除 STOP_UNCONFIRMED。
    const snapshot = await this.getCurrentPose();
    return buildGdkRecoveryState(snapshot);
  }

  async getCurrentPose(): Promise<RobotCurrentPoseSnapshot> {
    const status = mqttService.getStatus();
    if (status.state !== "connected") {
      throw new Error("MQTT 尚未连接，请先连接 broker");
    }
    const requestTopic = getRobotCurrentPoseRequestTopic();
    const responseTopic = getRobotCurrentPoseResponseTopic();
    const timeoutMs = readPositiveIntegerEnv("ROBOT_CURRENT_POSE_TIMEOUT_MS", DEFAULT_TIMEOUT_MS);
    const requestId = randomUUID();

    await mqttService.subscribe(responseTopic);
    const waiter = this.createCurrentPoseWaiter(responseTopic, requestId, timeoutMs);
    try {
      await mqttService.publishMessage({
        topic: requestTopic,
        payload: JSON.stringify({
          type: "get_current_pose",
          requestId,
          replyTopic: responseTopic,
          requestedAt: new Date().toISOString(),
        }),
        data: {
          requestId,
          requestType: "get_current_pose",
          responseTopic,
        },
      });

      return await waiter.promise;
    } catch (error) {
      waiter.cancel();
      throw error;
    }
  }

  async confirmGdkRecovery(
    input: RobotGdkRecoveryConfirmInput = {},
  ): Promise<RobotGdkRecoveryConfirmationSnapshot> {
    const status = mqttService.getStatus();
    if (status.state !== "connected") {
      throw new Error("MQTT 尚未连接，请先连接 broker");
    }
    const requestTopic = getRobotCurrentPoseRequestTopic();
    const responseTopic = getRobotCurrentPoseResponseTopic();
    const timeoutMs = readPositiveIntegerEnv(
      "ROBOT_GDK_RECOVERY_CONFIRM_TIMEOUT_MS",
      DEFAULT_GDK_RECOVERY_CONFIRM_TIMEOUT_MS,
    );
    const requestId = randomUUID();

    await mqttService.subscribe(responseTopic);
    const waiter = this.createGdkRecoveryConfirmWaiter(responseTopic, requestId, timeoutMs);
    try {
      await mqttService.publishMessage({
        topic: requestTopic,
        payload: JSON.stringify({
          type: "confirm_gdk_recovery",
          requestId,
          replyTopic: responseTopic,
          sampleCount: input.sampleCount,
          sampleIntervalMs: input.sampleIntervalMs,
          maxJointVelocity: input.maxJointVelocity,
          maxPositionDelta: input.maxPositionDelta,
          requestedAt: new Date().toISOString(),
        }),
        data: {
          requestId,
          requestType: "confirm_gdk_recovery",
          responseTopic,
        },
      });

      return await waiter.promise;
    } catch (error) {
      waiter.cancel();
      throw error;
    }
  }

  async getRobotIdentity(input: RobotIdentityInput = {}): Promise<RobotIdentitySnapshot> {
    const status = mqttService.getStatus();
    if (status.state !== "connected") {
      throw new Error("MQTT 尚未连接，请先连接 broker");
    }
    const requestTopic = getRobotIdentityRequestTopic();
    const responseTopic = getRobotIdentityResponseTopic();
    const timeoutMs = readPositiveIntegerEnv("ROBOT_IDENTITY_TIMEOUT_MS", DEFAULT_TIMEOUT_MS);
    const requestId = randomUUID();
    const gdkTimeoutMs = readPositiveInteger(input.timeoutMs, DEFAULT_GDK_IDENTITY_TIMEOUT_MS);

    await mqttService.subscribe(responseTopic);
    const waiter = this.createRobotIdentityWaiter(responseTopic, requestId, timeoutMs);
    try {
      await mqttService.publishMessage({
        topic: requestTopic,
        payload: JSON.stringify({
          type: "get_robot_identity",
          requestId,
          replyTopic: responseTopic,
          timeoutMs: gdkTimeoutMs,
          requestedAt: new Date().toISOString(),
        }),
        data: {
          requestId,
          requestType: "get_robot_identity",
          responseTopic,
        },
      });

      return await waiter.promise;
    } catch (error) {
      waiter.cancel();
      throw error;
    }
  }

  async captureCameraFrame(input: RobotCameraFrameInput = {}): Promise<RobotCameraFrameSnapshot> {
    const status = mqttService.getStatus();
    if (status.state !== "connected") {
      throw new Error("MQTT 尚未连接，请先连接 broker");
    }
    const requestTopic = getRobotCameraFrameRequestTopic();
    const responseTopic = getRobotCameraFrameResponseTopic();
    const timeoutMs = readPositiveIntegerEnv(
      "ROBOT_CAMERA_FRAME_TIMEOUT_MS",
      DEFAULT_CAMERA_FRAME_TIMEOUT_MS,
    );
    const requestId = randomUUID();
    const cameraId = input.cameraId?.trim() || "hand_left_color";
    const gdkTimeoutMs = readPositiveInteger(input.timeoutMs, DEFAULT_GDK_CAMERA_TIMEOUT_MS);

    await mqttService.subscribe(responseTopic);
    const waiter = this.createCameraFrameWaiter(responseTopic, requestId, timeoutMs);
    try {
      await mqttService.publishMessage({
        topic: requestTopic,
        payload: JSON.stringify({
          type: "get_camera_frame",
          requestId,
          replyTopic: responseTopic,
          cameraId,
          timeoutMs: gdkTimeoutMs,
          requestedAt: new Date().toISOString(),
        }),
        data: {
          requestId,
          requestType: "get_camera_frame",
          responseTopic,
          cameraId,
        },
      });

      return await waiter.promise;
    } catch (error) {
      waiter.cancel();
      throw error;
    }
  }

  async getCameraCalibration(
    input: RobotCameraCalibrationInput = {},
  ): Promise<RobotCameraCalibrationSnapshot> {
    const status = mqttService.getStatus();
    if (status.state !== "connected") {
      throw new Error("MQTT 尚未连接，请先连接 broker");
    }
    const requestTopic = getRobotCameraCalibrationRequestTopic();
    const responseTopic = getRobotCameraCalibrationResponseTopic();
    const timeoutMs = readPositiveIntegerEnv(
      "ROBOT_CAMERA_CALIBRATION_TIMEOUT_MS",
      DEFAULT_CAMERA_CALIBRATION_TIMEOUT_MS,
    );
    const requestId = randomUUID();
    const cameraIds = normalizeCameraIds(input.cameraIds);
    const gdkTimeoutMs = readPositiveInteger(input.timeoutMs, DEFAULT_GDK_CAMERA_TIMEOUT_MS);

    await mqttService.subscribe(responseTopic);
    const waiter = this.createCameraCalibrationWaiter(responseTopic, requestId, timeoutMs);
    try {
      await mqttService.publishMessage({
        topic: requestTopic,
        payload: JSON.stringify({
          type: "get_camera_calibration",
          requestId,
          replyTopic: responseTopic,
          cameraIds,
          includeExtrinsics: input.includeExtrinsics === true,
          timeoutMs: gdkTimeoutMs,
          requestedAt: new Date().toISOString(),
        }),
        data: {
          requestId,
          requestType: "get_camera_calibration",
          responseTopic,
          cameraIds,
        },
      });

      return await waiter.promise;
    } catch (error) {
      waiter.cancel();
      throw error;
    }
  }

  async getHighPrecisionMaps(
    input: RobotHighPrecisionMapInput = {},
  ): Promise<RobotHighPrecisionMapSnapshot> {
    const status = mqttService.getStatus();
    if (status.state !== "connected") {
      throw new Error("MQTT 尚未连接，请先连接 broker");
    }
    const requestTopic = getRobotHighPrecisionMapsRequestTopic();
    const responseTopic = getRobotHighPrecisionMapsResponseTopic();
    const timeoutMs = readPositiveIntegerEnv(
      "ROBOT_HIGH_PRECISION_MAPS_TIMEOUT_MS",
      DEFAULT_HIGH_PRECISION_MAPS_TIMEOUT_MS,
    );
    const requestId = randomUUID();
    const gdkTimeoutMs = readPositiveInteger(
      input.timeoutMs,
      readPositiveIntegerEnv(
        "ROBOT_HIGH_PRECISION_MAPS_GDK_TIMEOUT_MS",
        DEFAULT_HIGH_PRECISION_MAPS_GDK_TIMEOUT_MS,
      ),
    );
    const includePreview =
      input.includePreview === true
      || (input.includePreview !== false
        && readBooleanEnv("ROBOT_HIGH_PRECISION_MAPS_INCLUDE_PREVIEW", false));
    const previewMaxSide = readPositiveInteger(
      input.previewMaxSide,
      readPositiveIntegerEnv(
        "ROBOT_HIGH_PRECISION_MAPS_PREVIEW_MAX_SIDE",
        DEFAULT_HIGH_PRECISION_MAPS_PREVIEW_MAX_SIDE,
      ),
    );
    const previewTimeoutMs = readPositiveInteger(
      input.previewTimeoutMs,
      readPositiveIntegerEnv(
        "ROBOT_HIGH_PRECISION_MAPS_PREVIEW_TIMEOUT_MS",
        DEFAULT_HIGH_PRECISION_MAPS_PREVIEW_TIMEOUT_MS,
      ),
    );

    await mqttService.subscribe(responseTopic);
    const waiter = this.createHighPrecisionMapWaiter(responseTopic, requestId, timeoutMs);
    try {
      await mqttService.publishMessage({
        topic: requestTopic,
        payload: JSON.stringify({
          type: "get_high_precision_maps",
          requestId,
          replyTopic: responseTopic,
          mapId: normalizeOptionalMapId(input.mapId),
          timeoutMs: gdkTimeoutMs,
          includePreview,
          previewMaxSide,
          previewTimeoutMs,
          requestedAt: new Date().toISOString(),
        }),
        data: {
          requestId,
          requestType: "get_high_precision_maps",
          responseTopic,
          mapId: normalizeOptionalMapId(input.mapId),
          includePreview,
          previewMaxSide,
          previewTimeoutMs,
        },
      });

      return await waiter.promise;
    } catch (error) {
      waiter.cancel();
      throw error;
    }
  }

  private createCurrentPoseWaiter(
    responseTopic: string,
    requestId: string,
    timeoutMs: number,
  ): CurrentPoseWaiter {
    let settled = false;
    let unsubscribe: (() => void) | null = null;
    let rejectPromise: ((error: Error) => void) | null = null;
    const settle = (finish: () => void) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      unsubscribe?.();
      finish();
    };
    const timer = setTimeout(() => {
      settle(() => rejectPromise?.(new Error(`等待当前位姿响应超时 (${timeoutMs}ms)`)));
    }, timeoutMs);

    const promise = new Promise<RobotCurrentPoseSnapshot>((resolve, reject) => {
      rejectPromise = reject;
      unsubscribe = mqttService.onMessage((event) => {
        try {
          if (event.topic !== responseTopic || typeof event.payload !== "string") {
            return;
          }

          const response = parseCurrentPoseResponse(event);
          if (response.requestId !== requestId) {
            return;
          }

          if (response.ok === true) {
            settle(() => resolve(parseCurrentPoseSnapshot(response.data)));
            return;
          }

          settle(() => reject(new Error(readResponseErrorMessage(response.error, "当前位姿读取失败"))));
        } catch (error) {
          settle(() =>
            reject(error instanceof Error ? error : new Error("当前位姿响应解析失败")),
          );
        }
      });
    });

    return {
      promise,
      cancel: () => settle(() => undefined),
    };
  }

  private createCameraFrameWaiter(
    responseTopic: string,
    requestId: string,
    timeoutMs: number,
  ): CameraFrameWaiter {
    let settled = false;
    let unsubscribe: (() => void) | null = null;
    let rejectPromise: ((error: Error) => void) | null = null;
    const settle = (finish: () => void) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      unsubscribe?.();
      finish();
    };
    const timer = setTimeout(() => {
      settle(() => rejectPromise?.(new Error(`等待相机图像响应超时 (${timeoutMs}ms)`)));
    }, timeoutMs);

    const promise = new Promise<RobotCameraFrameSnapshot>((resolve, reject) => {
      rejectPromise = reject;
      unsubscribe = mqttService.onMessage((event) => {
        try {
          if (event.topic !== responseTopic || typeof event.payload !== "string") {
            return;
          }

          const response = parseCameraFrameResponse(event);
          if (response.requestId !== requestId) {
            return;
          }

          if (response.ok === true) {
            settle(() => resolve(parseCameraFrameSnapshot(response.data)));
            return;
          }

          settle(() => reject(new Error(readResponseErrorMessage(response.error, "相机图像读取失败"))));
        } catch (error) {
          settle(() =>
            reject(error instanceof Error ? error : new Error("相机图像响应解析失败")),
          );
        }
      });
    });

    return {
      promise,
      cancel: () => settle(() => undefined),
    };
  }

  private createRobotIdentityWaiter(
    responseTopic: string,
    requestId: string,
    timeoutMs: number,
  ): RobotIdentityWaiter {
    let settled = false;
    let unsubscribe: (() => void) | null = null;
    let rejectPromise: ((error: Error) => void) | null = null;
    const settle = (finish: () => void) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      unsubscribe?.();
      finish();
    };
    const timer = setTimeout(() => {
      settle(() => rejectPromise?.(new Error(`等待机器人身份响应超时 (${timeoutMs}ms)`)));
    }, timeoutMs);

    const promise = new Promise<RobotIdentitySnapshot>((resolve, reject) => {
      rejectPromise = reject;
      unsubscribe = mqttService.onMessage((event) => {
        try {
          if (event.topic !== responseTopic || typeof event.payload !== "string") {
            return;
          }

          const response = parseRobotIdentityResponse(event);
          if (response.requestId !== requestId) {
            return;
          }

          if (response.ok === true) {
            settle(() => resolve(parseRobotIdentitySnapshot(response.data)));
            return;
          }

          settle(() =>
            reject(new Error(readResponseErrorMessage(response.error, "机器人身份读取失败"))),
          );
        } catch (error) {
          settle(() =>
            reject(error instanceof Error ? error : new Error("机器人身份响应解析失败")),
          );
        }
      });
    });

    return {
      promise,
      cancel: () => settle(() => undefined),
    };
  }

  private createGdkRecoveryConfirmWaiter(
    responseTopic: string,
    requestId: string,
    timeoutMs: number,
  ): GdkRecoveryConfirmWaiter {
    let settled = false;
    let unsubscribe: (() => void) | null = null;
    let rejectPromise: ((error: Error) => void) | null = null;
    const settle = (finish: () => void) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      unsubscribe?.();
      finish();
    };
    const timer = setTimeout(() => {
      settle(() => rejectPromise?.(new Error(`等待恢复确认响应超时 (${timeoutMs}ms)`)));
    }, timeoutMs);

    const promise = new Promise<RobotGdkRecoveryConfirmationSnapshot>((resolve, reject) => {
      rejectPromise = reject;
      unsubscribe = mqttService.onMessage((event) => {
        try {
          if (event.topic !== responseTopic || typeof event.payload !== "string") {
            return;
          }

          const response = parseGdkRecoveryConfirmResponse(event);
          if (response.requestId !== requestId) {
            return;
          }

          if (response.ok === true) {
            settle(() => resolve(parseGdkRecoveryConfirmationSnapshot(response.data)));
            return;
          }

          settle(() => reject(new Error(readResponseErrorMessage(response.error, "恢复确认失败"))));
        } catch (error) {
          settle(() =>
            reject(error instanceof Error ? error : new Error("恢复确认响应解析失败")),
          );
        }
      });
    });

    return {
      promise,
      cancel: () => settle(() => undefined),
    };
  }

  private createCameraCalibrationWaiter(
    responseTopic: string,
    requestId: string,
    timeoutMs: number,
  ): CameraCalibrationWaiter {
    let settled = false;
    let unsubscribe: (() => void) | null = null;
    let rejectPromise: ((error: Error) => void) | null = null;
    const settle = (finish: () => void) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      unsubscribe?.();
      finish();
    };
    const timer = setTimeout(() => {
      settle(() => rejectPromise?.(new Error(`等待相机标定响应超时 (${timeoutMs}ms)`)));
    }, timeoutMs);

    const promise = new Promise<RobotCameraCalibrationSnapshot>((resolve, reject) => {
      rejectPromise = reject;
      unsubscribe = mqttService.onMessage((event) => {
        try {
          if (event.topic !== responseTopic || typeof event.payload !== "string") {
            return;
          }

          const response = parseCameraCalibrationResponse(event);
          if (response.requestId !== requestId) {
            return;
          }

          if (response.ok === true) {
            settle(() => resolve(parseCameraCalibrationSnapshot(response.data)));
            return;
          }

          settle(() => reject(new Error(readResponseErrorMessage(response.error, "相机标定读取失败"))));
        } catch (error) {
          settle(() =>
            reject(error instanceof Error ? error : new Error("相机标定响应解析失败")),
          );
        }
      });
    });

    return {
      promise,
      cancel: () => settle(() => undefined),
    };
  }

  private createHighPrecisionMapWaiter(
    responseTopic: string,
    requestId: string,
    timeoutMs: number,
  ): HighPrecisionMapWaiter {
    let settled = false;
    let unsubscribe: (() => void) | null = null;
    let rejectPromise: ((error: Error) => void) | null = null;
    const settle = (finish: () => void) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      unsubscribe?.();
      finish();
    };
    const timer = setTimeout(() => {
      settle(() => rejectPromise?.(new Error(`等待高精度地图响应超时 (${timeoutMs}ms)`)));
    }, timeoutMs);

    const promise = new Promise<RobotHighPrecisionMapSnapshot>((resolve, reject) => {
      rejectPromise = reject;
      unsubscribe = mqttService.onMessage((event) => {
        try {
          if (event.topic !== responseTopic || typeof event.payload !== "string") {
            return;
          }

          const response = parseHighPrecisionMapResponse(event);
          if (response.requestId !== requestId) {
            return;
          }

          if (response.ok === true) {
            settle(() => resolve(parseHighPrecisionMapSnapshot(response.data)));
            return;
          }

          settle(() =>
            reject(new Error(readResponseErrorMessage(response.error, "高精度地图读取失败"))),
          );
        } catch (error) {
          settle(() =>
            reject(error instanceof Error ? error : new Error("高精度地图响应解析失败")),
          );
        }
      });
    });

    return {
      promise,
      cancel: () => settle(() => undefined),
    };
  }
}

export const robotStateMqttService = new RobotStateMqttService();

const parseCurrentPoseResponse = (event: MqttEvent): CurrentPoseResponse => {
  try {
    const decoded = JSON.parse(event.payload ?? "") as unknown;
    if (!isRecord(decoded)) {
      throw new Error("响应不是 JSON object");
    }
    return decoded;
  } catch (error) {
    throw new Error(`当前位姿响应解析失败：${error instanceof Error ? error.message : String(error)}`);
  }
};

const parseCameraFrameResponse = (event: MqttEvent): CameraFrameResponse => {
  try {
    const decoded = JSON.parse(event.payload ?? "") as unknown;
    if (!isRecord(decoded)) {
      throw new Error("响应不是 JSON object");
    }
    return decoded;
  } catch (error) {
    throw new Error(`相机图像响应解析失败：${error instanceof Error ? error.message : String(error)}`);
  }
};

const parseRobotIdentityResponse = (event: MqttEvent): RobotIdentityResponse => {
  try {
    const decoded = JSON.parse(event.payload ?? "") as unknown;
    if (!isRecord(decoded)) {
      throw new Error("响应不是 JSON object");
    }
    return decoded;
  } catch (error) {
    throw new Error(`机器人身份响应解析失败：${error instanceof Error ? error.message : String(error)}`);
  }
};

const parseCameraCalibrationResponse = (event: MqttEvent): CameraCalibrationResponse => {
  try {
    const decoded = JSON.parse(event.payload ?? "") as unknown;
    if (!isRecord(decoded)) {
      throw new Error("响应不是 JSON object");
    }
    return decoded;
  } catch (error) {
    throw new Error(`相机标定响应解析失败：${error instanceof Error ? error.message : String(error)}`);
  }
};

const parseHighPrecisionMapResponse = (event: MqttEvent): HighPrecisionMapResponse => {
  try {
    const decoded = JSON.parse(event.payload ?? "") as unknown;
    if (!isRecord(decoded)) {
      throw new Error("响应不是 JSON object");
    }
    return decoded;
  } catch (error) {
    throw new Error(`高精度地图响应解析失败：${error instanceof Error ? error.message : String(error)}`);
  }
};

const parseGdkRecoveryConfirmResponse = (event: MqttEvent): GdkRecoveryConfirmResponse => {
  try {
    const decoded = JSON.parse(event.payload ?? "") as unknown;
    if (!isRecord(decoded)) {
      throw new Error("响应不是 JSON object");
    }
    return decoded;
  } catch (error) {
    throw new Error(`恢复确认响应解析失败：${error instanceof Error ? error.message : String(error)}`);
  }
};

const parseCurrentPoseSnapshot = (value: unknown): RobotCurrentPoseSnapshot => {
  if (!isRecord(value) || value.available !== true || !isRecord(value.groups)) {
    throw new Error("当前位姿响应缺少有效 data.groups");
  }
  return value as unknown as RobotCurrentPoseSnapshot;
};

const parseGdkRecoveryConfirmationSnapshot = (
  value: unknown,
): RobotGdkRecoveryConfirmationSnapshot => {
  if (
    !isRecord(value)
    || value.available !== true
    || value.action !== "confirm_gdk_recovery"
    || value.confirmed !== true
  ) {
    throw new Error("恢复确认响应缺少有效 data");
  }
  return value as unknown as RobotGdkRecoveryConfirmationSnapshot;
};

const parseCameraFrameSnapshot = (value: unknown): RobotCameraFrameSnapshot => {
  if (
    !isRecord(value)
    || value.available !== true
    || typeof value.mimeType !== "string"
    || typeof value.imageBase64 !== "string"
    || typeof value.cameraId !== "string"
  ) {
    throw new Error("相机图像响应缺少有效 data");
  }
  return {
    ...(value as unknown as RobotCameraFrameSnapshot),
    dataUrl: `data:${value.mimeType};base64,${value.imageBase64}`,
  };
};

const parseRobotIdentitySnapshot = (value: unknown): RobotIdentitySnapshot => {
  if (
    !isRecord(value)
    || value.available !== true
    || typeof value.robotAid !== "string"
    || typeof value.robotSerial !== "string"
    || typeof value.suggestedRobotSerial !== "string"
  ) {
    throw new Error("机器人身份响应缺少有效 data");
  }
  return value as unknown as RobotIdentitySnapshot;
};

const parseCameraCalibrationSnapshot = (value: unknown): RobotCameraCalibrationSnapshot => {
  if (
    !isRecord(value)
    || value.available !== true
    || !Array.isArray(value.calibrations)
    || value.calibrations.length === 0
  ) {
    throw new Error("相机标定响应缺少有效 data.calibrations");
  }
  return value as unknown as RobotCameraCalibrationSnapshot;
};

const parseHighPrecisionMapSnapshot = (value: unknown): RobotHighPrecisionMapSnapshot => {
  if (
    !isRecord(value)
    || value.available !== true
    || value.action !== "get_high_precision_maps"
    || !Array.isArray(value.maps)
    || typeof value.mapCount !== "number"
  ) {
    throw new Error("高精度地图响应缺少有效 data.maps");
  }
  return value as unknown as RobotHighPrecisionMapSnapshot;
};

const buildGdkRecoveryState = (snapshot: RobotCurrentPoseSnapshot): RobotGdkRecoveryState => {
  const recovery = snapshot.gdk_recovery;
  const required = isGdkRecoveryRequired(recovery);
  return {
    available: true,
    backend: snapshot.backend,
    action: "get_gdk_recovery_state",
    checkedAt: snapshot.collectedAt,
    source: "get_current_pose",
    required,
    confirmed: !required,
    state: required ? "STOP_UNCONFIRMED" : "CONFIRMED",
    robot_stop_confirmed: !required,
    ...(recovery ? { gdk_recovery: recovery } : {}),
  };
};

const isGdkRecoveryRequired = (recovery: RobotGdkRecoveryPayload | undefined): boolean => {
  if (!recovery) {
    return false;
  }
  return (
    recovery.required === true
    || recovery.confirmed === false
    || normalizeState(recovery.state) === "stop_unconfirmed"
    || normalizeState(recovery.requirement?.state) === "stop_unconfirmed"
    || recovery.robot_stop_confirmed === false
    || recovery.requirement?.robot_stop_confirmed === false
  );
};

const readResponseErrorMessage = (error: unknown, fallback: string): string => {
  if (isRecord(error) && typeof error.message === "string" && error.message.trim()) {
    return error.message.trim();
  }
  return fallback;
};

const readPositiveInteger = (value: unknown, fallback: number): number => {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) {
    return value;
  }
  return fallback;
};

const readPositiveIntegerEnv = (key: string, fallback: number): number => {
  const value = Number(process.env[key]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
};

const readBooleanEnv = (key: string, fallback: boolean): boolean => {
  const value = process.env[key]?.trim().toLowerCase();
  if (!value) {
    return fallback;
  }
  if (["1", "true", "yes", "on"].includes(value)) {
    return true;
  }
  if (["0", "false", "no", "off"].includes(value)) {
    return false;
  }
  return fallback;
};

const normalizeCameraIds = (value: RobotCameraCalibrationInput["cameraIds"]): string[] => {
  if (!Array.isArray(value) || value.length === 0) {
    return ["hand_left_color"];
  }
  const cameraIds = value
    .map((item) => item.trim())
    .filter((item, index, items) => item.length > 0 && items.indexOf(item) === index);
  return cameraIds.length > 0 ? cameraIds : ["hand_left_color"];
};

const normalizeOptionalMapId = (value: RobotHighPrecisionMapInput["mapId"]): number | undefined => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 255) {
    return undefined;
  }
  return value;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const normalizeState = (value: unknown): string | null => {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value.trim().toLowerCase();
  return normalized || null;
};
