import { randomUUID } from "node:crypto";
import type {
  MqttEvent,
  PointRecordingDeletePointInput,
  PointRecordingDeletePointResult,
  PointRecordingSaveInitialPhotoPointInput,
  PointRecordingSaveInitialPhotoPointResult,
  PointRecordingSaveTargetPointInput,
  PointRecordingSaveTargetPointResult,
  PointRecordingSubmitInput,
  PointRecordingSubmitResult,
} from "@geniestudio/shared";
import { mqttService } from "./mqttService";
import {
  getPointRecordingSaveInitialPhotoRequestTopic,
  getPointRecordingSaveInitialPhotoResponseTopic,
  getPointRecordingSaveTargetRequestTopic,
  getPointRecordingSaveTargetResponseTopic,
  getPointRecordingDeleteInitialPhotoRequestTopic,
  getPointRecordingDeleteInitialPhotoResponseTopic,
  getPointRecordingDeleteTargetRequestTopic,
  getPointRecordingDeleteTargetResponseTopic,
  getPointRecordingSubmitRequestTopic,
  getPointRecordingSubmitResponseTopic,
} from "./mqttTopicConfig";

const DEFAULT_TIMEOUT_MS = 30_000;
const SAVE_TARGET_TIMEOUT_MS = 90_000;
const SAVE_INITIAL_TIMEOUT_MS = 180_000;
const SUBMIT_RECORDING_TIMEOUT_MS = 180_000;

type PointRecordingResponse = {
  type?: unknown;
  requestId?: unknown;
  ok?: unknown;
  executorAid?: unknown;
  data?: unknown;
  error?: unknown;
};

type Waiter<T> = {
  promise: Promise<T>;
  cancel: () => void;
};

class PointRecordingRemoteMqttService {
  async saveTargetPoint(
    input: PointRecordingSaveTargetPointInput,
  ): Promise<PointRecordingSaveTargetPointResult> {
    this.assertConnected();
    validateSavePointInput(input);
    const requestTopic = getPointRecordingSaveTargetRequestTopic();
    const responseTopic = getPointRecordingSaveTargetResponseTopic();
    const requestId = randomUUID();

    await mqttService.subscribe(responseTopic);
    const waiter = createWaiter(
      responseTopic,
      requestId,
      readPositiveIntegerEnv("POINT_RECORDING_SAVE_TARGET_TIMEOUT_MS", SAVE_TARGET_TIMEOUT_MS),
      parseSaveTargetResult,
      "目标点位保存",
    );
    try {
      await mqttService.publishMessage({
        topic: requestTopic,
        payload: JSON.stringify({
          type: "save_qr_target_point",
          requestId,
          replyTopic: responseTopic,
          robotSerial: input.robotSerial.trim(),
          projectName: input.projectName.trim(),
          pointName: input.pointName.trim(),
          arm: input.arm,
          cameraId: input.cameraId.trim(),
          mapName: input.mapName?.trim() || undefined,
          timeoutMs: input.timeoutMs,
          requestedAt: new Date().toISOString(),
        }),
        data: {
          requestId,
          requestType: "save_qr_target_point",
          responseTopic,
        },
      });
      return await waiter.promise;
    } catch (error) {
      waiter.cancel();
      throw error;
    }
  }

  async saveInitialPhotoPoint(
    input: PointRecordingSaveInitialPhotoPointInput,
  ): Promise<PointRecordingSaveInitialPhotoPointResult> {
    this.assertConnected();
    validateSavePointInput(input);
    const requestTopic = getPointRecordingSaveInitialPhotoRequestTopic();
    const responseTopic = getPointRecordingSaveInitialPhotoResponseTopic();
    const requestId = randomUUID();

    await mqttService.subscribe(responseTopic);
    const waiter = createWaiter(
      responseTopic,
      requestId,
      readPositiveIntegerEnv("POINT_RECORDING_SAVE_INITIAL_TIMEOUT_MS", SAVE_INITIAL_TIMEOUT_MS),
      parseSaveInitialPhotoResult,
      "初始拍照点位保存",
    );
    try {
      await mqttService.publishMessage({
        topic: requestTopic,
        payload: JSON.stringify({
          type: "save_qr_initial_photo_point",
          requestId,
          replyTopic: responseTopic,
          robotSerial: input.robotSerial.trim(),
          projectName: input.projectName.trim(),
          pointName: input.pointName.trim(),
          arm: input.arm,
          cameraId: input.cameraId.trim(),
          mapName: input.mapName?.trim() || undefined,
          timeoutMs: input.timeoutMs,
          minMarkers: input.minMarkers,
          requestedAt: new Date().toISOString(),
        }),
        data: {
          requestId,
          requestType: "save_qr_initial_photo_point",
          responseTopic,
        },
      });
      return await waiter.promise;
    } catch (error) {
      waiter.cancel();
      throw error;
    }
  }

  async deleteTargetPoint(input: PointRecordingDeletePointInput): Promise<PointRecordingDeletePointResult> {
    this.assertConnected();
    validateDeletePointInput(input);
    const requestTopic = getPointRecordingDeleteTargetRequestTopic();
    const responseTopic = getPointRecordingDeleteTargetResponseTopic();
    const requestId = randomUUID();

    await mqttService.subscribe(responseTopic);
    const waiter = createWaiter(
      responseTopic,
      requestId,
      readPositiveIntegerEnv("POINT_RECORDING_DELETE_TARGET_TIMEOUT_MS", DEFAULT_TIMEOUT_MS),
      (value) => parseDeletePointResult(value, "delete_qr_target_point", "target"),
      "目标点位删除",
    );
    try {
      await mqttService.publishMessage({
        topic: requestTopic,
        payload: JSON.stringify({
          type: "delete_qr_target_point",
          requestId,
          replyTopic: responseTopic,
          robotSerial: input.robotSerial.trim(),
          projectName: input.projectName.trim(),
          pointName: input.pointName.trim(),
          requestedAt: new Date().toISOString(),
        }),
        data: {
          requestId,
          requestType: "delete_qr_target_point",
          responseTopic,
        },
      });
      return await waiter.promise;
    } catch (error) {
      waiter.cancel();
      throw error;
    }
  }

  async deleteInitialPhotoPoint(input: PointRecordingDeletePointInput): Promise<PointRecordingDeletePointResult> {
    this.assertConnected();
    validateDeletePointInput(input);
    const requestTopic = getPointRecordingDeleteInitialPhotoRequestTopic();
    const responseTopic = getPointRecordingDeleteInitialPhotoResponseTopic();
    const requestId = randomUUID();

    await mqttService.subscribe(responseTopic);
    const waiter = createWaiter(
      responseTopic,
      requestId,
      readPositiveIntegerEnv("POINT_RECORDING_DELETE_INITIAL_PHOTO_TIMEOUT_MS", DEFAULT_TIMEOUT_MS),
      (value) => parseDeletePointResult(value, "delete_qr_initial_photo_point", "initial_photo"),
      "初始拍照点位删除",
    );
    try {
      await mqttService.publishMessage({
        topic: requestTopic,
        payload: JSON.stringify({
          type: "delete_qr_initial_photo_point",
          requestId,
          replyTopic: responseTopic,
          robotSerial: input.robotSerial.trim(),
          projectName: input.projectName.trim(),
          pointName: input.pointName.trim(),
          requestedAt: new Date().toISOString(),
        }),
        data: {
          requestId,
          requestType: "delete_qr_initial_photo_point",
          responseTopic,
        },
      });
      return await waiter.promise;
    } catch (error) {
      waiter.cancel();
      throw error;
    }
  }

  async submitRecording(input: PointRecordingSubmitInput): Promise<PointRecordingSubmitResult> {
    this.assertConnected();
    validateProjectInput(input);
    const requestTopic = getPointRecordingSubmitRequestTopic();
    const responseTopic = getPointRecordingSubmitResponseTopic();
    const requestId = randomUUID();

    await mqttService.subscribe(responseTopic);
    const waiter = createWaiter(
      responseTopic,
      requestId,
      readPositiveIntegerEnv("POINT_RECORDING_SUBMIT_TIMEOUT_MS", SUBMIT_RECORDING_TIMEOUT_MS),
      parseSubmitResult,
      "点位录制提交",
    );
    try {
      await mqttService.publishMessage({
        topic: requestTopic,
        payload: JSON.stringify({
          type: "submit_point_recording",
          requestId,
          replyTopic: responseTopic,
          robotSerial: input.robotSerial.trim(),
          projectName: input.projectName.trim(),
          requestedAt: new Date().toISOString(),
        }),
        data: {
          requestId,
          requestType: "submit_point_recording",
          responseTopic,
        },
      });
      return await waiter.promise;
    } catch (error) {
      waiter.cancel();
      throw error;
    }
  }

  private assertConnected(): void {
    if (mqttService.getStatus().state !== "connected") {
      throw new Error("MQTT 尚未连接，请先连接 broker");
    }
  }
}

export const pointRecordingRemoteMqttService = new PointRecordingRemoteMqttService();

const createWaiter = <T>(
  responseTopic: string,
  requestId: string,
  timeoutMs: number,
  parseData: (value: unknown) => T,
  label: string,
): Waiter<T> => {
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
    settle(() => rejectPromise?.(new Error(`${label}响应超时 (${timeoutMs}ms)`)));
  }, timeoutMs);

  const promise = new Promise<T>((resolve, reject) => {
    rejectPromise = reject;
    unsubscribe = mqttService.onMessage((event: MqttEvent) => {
      if (event.topic !== responseTopic || typeof event.payload !== "string") {
        return;
      }
      try {
        const response = parseResponse(event.payload, label);
        if (response.requestId !== requestId) {
          return;
        }
        if (response.ok === true) {
          settle(() => resolve(parseData(response.data)));
          return;
        }
        settle(() => reject(new Error(readResponseErrorMessage(response.error, `${label}失败`))));
      } catch (error) {
        settle(() => reject(error instanceof Error ? error : new Error(`${label}响应解析失败`)));
      }
    });
  });

  return {
    promise,
    cancel: () => settle(() => undefined),
  };
};

const parseResponse = (payload: string, label: string): PointRecordingResponse => {
  try {
    const decoded = JSON.parse(payload) as unknown;
    if (!isRecord(decoded)) {
      throw new Error("响应不是 JSON object");
    }
    return decoded;
  } catch (error) {
    throw new Error(`${label}响应解析失败：${error instanceof Error ? error.message : String(error)}`);
  }
};

const parseSaveTargetResult = (value: unknown): PointRecordingSaveTargetPointResult => {
  if (
    !isRecord(value)
    || value.available !== true
    || value.action !== "save_qr_target_point"
    || value.pointKind !== "target"
    || typeof value.pointName !== "string"
  ) {
    throw new Error("目标点位保存响应缺少有效 data");
  }
  return value as unknown as PointRecordingSaveTargetPointResult;
};

const parseSaveInitialPhotoResult = (
  value: unknown,
): PointRecordingSaveInitialPhotoPointResult => {
  if (
    !isRecord(value)
    || value.available !== true
    || value.action !== "save_qr_initial_photo_point"
    || value.pointKind !== "initial_photo"
    || typeof value.pointName !== "string"
  ) {
    throw new Error("初始拍照点位保存响应缺少有效 data");
  }
  return value as unknown as PointRecordingSaveInitialPhotoPointResult;
};

const parseDeletePointResult = (
  value: unknown,
  action: PointRecordingDeletePointResult["action"],
  pointKind: PointRecordingDeletePointResult["pointKind"],
): PointRecordingDeletePointResult => {
  if (
    !isRecord(value)
    || value.available !== true
    || value.action !== action
    || value.pointKind !== pointKind
    || typeof value.pointName !== "string"
    || !Array.isArray(value.deletedPaths)
    || typeof value.targetPointCount !== "number"
    || typeof value.initialPhotoPointCount !== "number"
  ) {
    throw new Error(`${pointKind === "target" ? "目标点位" : "初始拍照点位"}删除响应缺少有效 data`);
  }
  return value as unknown as PointRecordingDeletePointResult;
};

const parseSubmitResult = (value: unknown): PointRecordingSubmitResult => {
  if (
    !isRecord(value)
    || value.available !== true
    || value.action !== "submit_point_recording"
    || typeof value.submittedAt !== "string"
  ) {
    throw new Error("点位录制提交响应缺少有效 data");
  }
  return value as unknown as PointRecordingSubmitResult;
};

const validateSavePointInput = (input: PointRecordingSaveTargetPointInput): void => {
  validateProjectInput(input);
  if (!input.pointName.trim()) {
    throw new Error("请输入点位名称");
  }
  if (input.arm !== "left_arm" && input.arm !== "right_arm") {
    throw new Error("执行手臂必须是左臂或右臂");
  }
  if (!input.cameraId.trim()) {
    throw new Error("请选择摄像头");
  }
};

const validateDeletePointInput = (input: PointRecordingDeletePointInput): void => {
  validateProjectInput(input);
  if (!input.pointName.trim()) {
    throw new Error("请输入点位名称");
  }
};

const validateProjectInput = (input: PointRecordingSubmitInput): void => {
  if (!input.robotSerial.trim()) {
    throw new Error("请输入机器人 SN");
  }
  if (!input.projectName.trim()) {
    throw new Error("请输入项目名称");
  }
};

const readResponseErrorMessage = (error: unknown, fallback: string): string => {
  if (isRecord(error) && typeof error.message === "string" && error.message.trim()) {
    return appendSdkQualitySummary(error.message.trim(), error);
  }
  return fallback;
};

const appendSdkQualitySummary = (message: string, error: Record<string, unknown>): string => {
  const details = isRecord(error.details) ? error.details : null;
  const sdk = details && isRecord(details.sdk) ? details.sdk : null;
  const quality = sdk && isRecord(sdk.quality) ? sdk.quality : null;
  const stats = sdk && isRecord(sdk.stats) ? sdk.stats : null;
  const markerCount = readNumberField(quality, "nMarkers")
    ?? readNumberField(stats, "n_markers");
  const reprojPx = readNumberField(quality, "reprojPx")
    ?? readNumberField(stats, "reproj_px");
  const parts: string[] = [];
  if (markerCount !== null) {
    parts.push(`识别 marker ${markerCount} 个`);
  }
  if (reprojPx !== null) {
    parts.push(`重投影 ${reprojPx.toFixed(2)}px`);
  }
  return parts.length > 0 ? `${message}（${parts.join("，")}）` : message;
};

const readNumberField = (value: Record<string, unknown> | null, key: string): number | null => {
  if (!value) {
    return null;
  }
  const item = value[key];
  return typeof item === "number" && Number.isFinite(item) ? item : null;
};

const readPositiveIntegerEnv = (key: string, fallback: number): number => {
  const value = Number(process.env[key]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
