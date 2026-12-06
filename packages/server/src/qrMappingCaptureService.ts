import { randomUUID } from "node:crypto";
import type {
  MqttEvent,
  QrMappingCameraCaptureFrameEvent,
  QrMappingStartCameraCaptureInput,
  QrMappingStartCameraCaptureResult,
  QrMappingStopCameraCaptureInput,
  QrMappingStopCameraCaptureResult,
  RobotCameraCaptureFrame,
  OrgContext,
  RpaasAuthSession,
} from "@geniestudio/shared";
import { mqttService } from "./mqttService";
import { scopeIncludes } from "./auth/scope";
import {
  buildQrMappingCaptureFrameTopic,
  getQrMappingCaptureStartRequestTopic,
  getQrMappingCaptureStartResponseTopic,
  getQrMappingCaptureStopRequestTopic,
  getQrMappingCaptureStopResponseTopic,
} from "./mqttTopicConfig";

const START_RESPONSE_TIMEOUT_MS = 35_000;
const STOP_RESPONSE_TIMEOUT_MS = 12_000;
const DEFAULT_GDK_CAMERA_TIMEOUT_MS = 3_000;

type CameraCaptureResponse = {
  type?: unknown;
  requestId?: unknown;
  ok?: unknown;
  data?: unknown;
  error?: unknown;
};

type ActiveCapture = {
  auth: RpaasAuthSession;
  sessionId: string;
  frameTopic: string;
  input: QrMappingStartCameraCaptureInput;
  responseTopics: Set<string>;
  unsubscribeMessages: () => void;
  savedCount: number;
  savedFrameIds: Set<string>;
};

type FrameSink = (event: QrMappingCameraCaptureFrameEvent) => void;

class QrMappingCaptureService {
  private active: ActiveCapture | null = null;
  private frameSink: FrameSink | null = null;
  private unsubscribeConnection: (() => void) | null = null;

  /** 监听 MQTT 连接状态；掉线/断开时自动回收本地采集会话，避免残留订阅与机器人端录帧。 */
  observeConnection(): void {
    this.unsubscribeConnection = mqttService.onConnectionStateChange((state) => {
      if (state !== "connected") {
        this.cleanupActiveLocal();
      }
    });
  }

  /** 释放连接监听（应用退出时调用） */
  dispose(): void {
    this.unsubscribeConnection?.();
    this.unsubscribeConnection = null;
  }

  setFrameSink(frameSink: FrameSink): void {
    this.frameSink = frameSink;
  }

  getActiveScope(): OrgContext | undefined {
    const auth = this.active?.auth;
    return auth ? { tenantId: auth.tenantId, projectId: auth.projectId } : undefined;
  }

  async start(
    input: QrMappingStartCameraCaptureInput,
    auth: RpaasAuthSession,
  ): Promise<QrMappingStartCameraCaptureResult> {
    this.assertConnected();
    if (this.active) {
      throw new Error("二维码建图采集正在运行，请先结束当前采集");
    }
    normalizeCaptureInput(input);

    const timeoutMs = readPositiveInteger(input.timeoutMs, DEFAULT_GDK_CAMERA_TIMEOUT_MS);
    const sessionId = randomUUID();
    const requestId = randomUUID();
    const frameTopic = buildQrMappingCaptureFrameTopic(sessionId);
    const responseTopic = `${getQrMappingCaptureStartResponseTopic()}/${sessionId}`;

    mqttService.suppressPayloadForTopic(frameTopic);
    await mqttService.subscribe(frameTopic);
    await mqttService.subscribe(responseTopic);

    const active: ActiveCapture = {
      auth,
      sessionId,
      frameTopic,
      input,
      responseTopics: new Set([responseTopic]),
      unsubscribeMessages: () => undefined,
      savedCount: 0,
      savedFrameIds: new Set(),
    };
    active.unsubscribeMessages = mqttService.onMessage((event) => {
      if (event.topic === frameTopic) {
        this.handleFrameEvent(active, event);
      }
    });
    this.active = active;

    const waiter = waitForResponse<QrMappingStartCameraCaptureResult>(
      responseTopic,
      requestId,
      START_RESPONSE_TIMEOUT_MS,
      parseStartResult,
      "相机连续采集启动",
    );

    try {
      await mqttService.publishMessage({
        topic: getQrMappingCaptureStartRequestTopic(),
        payload: JSON.stringify({
          type: "start_qr_capture",
          requestId,
          replyTopic: responseTopic,
          sessionId,
          frameTopic,
          robotSerial: input.robotSerial.trim(),
          projectName: input.projectName.trim(),
          cameraId: input.cameraId,
          markerType: input.markerType,
          qrType: input.markerType,
          markerSizeMeters: input.markerSizeMeters,
          captureRateFps: input.captureRateFps,
          fps: input.captureRateFps,
          timeoutMs,
          resetExisting: false,
          requestedAt: new Date().toISOString(),
        }),
        data: {
          requestId,
          requestType: "start_qr_capture",
          sessionId,
          frameTopic,
        },
      });
      const result = await waiter.promise;
      return result;
    } catch (error) {
      waiter.cancel();
      this.cleanupActive(active);
      throw error;
    }
  }

  async stop(
    input: QrMappingStopCameraCaptureInput,
    auth?: RpaasAuthSession,
  ): Promise<QrMappingStopCameraCaptureResult> {
    this.assertConnected();
    const active = this.active;
    if (!active || active.sessionId !== input.sessionId.trim()) {
      throw new Error("未找到正在运行的二维码建图采集会话");
    }
    if (auth && !scopeIncludes(auth, {
      tenantId: active.auth.tenantId,
      projectId: active.auth.projectId,
    })) {
      throw new Error("采集会话不存在或无权操作");
    }

    const requestId = randomUUID();
    const responseTopic = `${getQrMappingCaptureStopResponseTopic()}/${active.sessionId}`;
    await mqttService.subscribe(responseTopic);
    active.responseTopics.add(responseTopic);
    const waiter = waitForResponse<QrMappingStopCameraCaptureResult>(
      responseTopic,
      requestId,
      STOP_RESPONSE_TIMEOUT_MS,
      parseStopResult,
      "相机连续采集停止",
    );

    let stopped = false;
    try {
      await mqttService.publishMessage({
        topic: getQrMappingCaptureStopRequestTopic(),
        payload: JSON.stringify({
          type: "stop_qr_capture",
          requestId,
          replyTopic: responseTopic,
          sessionId: active.sessionId,
          requestedAt: new Date().toISOString(),
        }),
        data: {
          requestId,
          requestType: "stop_qr_capture",
          sessionId: active.sessionId,
        },
      });
      const result = await waiter.promise;
      stopped = true;
      return {
        ...result,
        framesSaved: Math.max(result.framesSaved ?? 0, active.savedCount),
      };
    } finally {
      waiter.cancel();
      if (stopped) {
        this.cleanupActive(active);
      }
    }
  }

  async stopActiveIfAny(): Promise<void> {
    const active = this.active;
    if (!active) {
      return;
    }
    try {
      await this.stop({ sessionId: active.sessionId }, active.auth);
    } catch {
      this.cleanupActive(active);
    }
  }

  private handleFrameEvent(active: ActiveCapture, event: MqttEvent): void {
    let frame: RobotCameraCaptureFrame;
    try {
      frame = parseFrame(event.payload);
    } catch (error) {
      this.frameSink?.({
        sessionId: active.sessionId,
        frame: buildInvalidFramePlaceholder(active),
        savedCount: active.savedCount,
        error: error instanceof Error ? error.message : "相机帧解析失败",
      });
      return;
    }
    if (frame.sessionId !== active.sessionId) {
      return;
    }

    const capturedFrame = readCapturedFrame(event.payload);
    if (capturedFrame && !active.savedFrameIds.has(capturedFrame.id)) {
      active.savedFrameIds.add(capturedFrame.id);
      active.savedCount = active.savedFrameIds.size;
    }
    this.frameSink?.({
      sessionId: active.sessionId,
      frame,
      capturedFrame,
      savedCount: active.savedCount,
    });
  }

  private cleanupActive(active: ActiveCapture): void {
    if (this.active !== active) {
      return;
    }
    active.unsubscribeMessages();
    mqttService.unsuppressPayloadForTopic(active.frameTopic);
    void mqttService.unsubscribe(active.frameTopic).catch(() => undefined);
    for (const topic of active.responseTopics) {
      void mqttService.unsubscribe(topic).catch(() => undefined);
    }
    this.active = null;
  }

  /**
   * 仅清理本地会话状态，不向 executor 发停止请求。
   * 用于 MQTT 掉线/断开后：broker 已不可达，发请求只会超时，直接释放本地状态即可。
   */
  private cleanupActiveLocal(): void {
    const active = this.active;
    if (!active) {
      return;
    }
    this.cleanupActive(active);
  }

  private assertConnected(): void {
    if (mqttService.getStatus().state !== "connected") {
      throw new Error("MQTT 尚未连接，请先连接 broker");
    }
  }
}

export const qrMappingCaptureService = new QrMappingCaptureService();

const waitForResponse = <T>(
  responseTopic: string,
  requestId: string,
  timeoutMs: number,
  parseData: (value: unknown) => T,
  label: string,
): { promise: Promise<T>; cancel: () => void } => {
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
    unsubscribe = mqttService.onMessage((event) => {
      if (event.topic !== responseTopic || typeof event.payload !== "string") {
        return;
      }
      try {
        const response = parseResponse(event.payload);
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

const normalizeCaptureInput = (input: QrMappingStartCameraCaptureInput): void => {
  if (!input.robotSerial.trim()) {
    throw new Error("请输入机器人 SN");
  }
  if (!input.projectName.trim()) {
    throw new Error("请输入项目名称");
  }
  if (!input.cameraId.trim()) {
    throw new Error("请选择相机");
  }
  if (!Number.isFinite(input.markerSizeMeters) || input.markerSizeMeters <= 0) {
    throw new Error("二维码尺寸必须大于 0");
  }
  if (!Number.isInteger(input.captureRateFps) || input.captureRateFps < 1 || input.captureRateFps > 10) {
    throw new Error("采集频率必须在 1~10 FPS");
  }
};

const parseResponse = (payload: string): CameraCaptureResponse => {
  const decoded = JSON.parse(payload) as unknown;
  if (!isRecord(decoded)) {
    throw new Error("响应不是 JSON object");
  }
  return decoded;
};

const parseStartResult = (value: unknown): QrMappingStartCameraCaptureResult => {
  if (
    !isRecord(value)
    || typeof value.sessionId !== "string"
    || typeof value.frameTopic !== "string"
    || typeof value.cameraId !== "string"
    || typeof value.captureRateFps !== "number"
    || typeof value.timeoutMs !== "number"
    || typeof value.startedAt !== "string"
  ) {
    throw new Error("相机连续采集启动响应缺少有效 data");
  }
  return value as unknown as QrMappingStartCameraCaptureResult;
};

const parseStopResult = (value: unknown): QrMappingStopCameraCaptureResult => {
  if (!isRecord(value) || typeof value.sessionId !== "string") {
    throw new Error("相机连续采集停止响应缺少有效 data.sessionId");
  }
  return value as unknown as QrMappingStopCameraCaptureResult;
};

const parseFrame = (payload: unknown): RobotCameraCaptureFrame => {
  if (typeof payload !== "string") {
    throw new Error("相机帧 payload 缺失");
  }
  const decoded = JSON.parse(payload) as unknown;
  if (
    !isRecord(decoded)
    || (decoded.type !== "camera_capture_frame" && decoded.type !== "qr_capture_frame")
    || typeof decoded.sessionId !== "string"
    || typeof decoded.frameIndex !== "number"
    || typeof decoded.cameraId !== "string"
    || typeof decoded.mimeType !== "string"
    || typeof decoded.imageBase64 !== "string"
    || typeof decoded.width !== "number"
    || typeof decoded.height !== "number"
    || typeof decoded.encoding !== "string"
    || typeof decoded.capturedAt !== "string"
  ) {
    throw new Error("相机帧响应缺少有效字段");
  }
  return {
    ...(decoded as unknown as RobotCameraCaptureFrame),
    dataUrl: `data:${decoded.mimeType};base64,${decoded.imageBase64}`,
  };
};

const readCapturedFrame = (payload: unknown): QrMappingCameraCaptureFrameEvent["capturedFrame"] => {
  if (typeof payload !== "string") {
    return undefined;
  }
  try {
    const decoded = JSON.parse(payload) as unknown;
    if (!isRecord(decoded) || !isRecord(decoded.capturedFrame)) {
      return undefined;
    }
    const frame = decoded.capturedFrame;
    if (
      typeof frame.id !== "string"
      || typeof frame.fileName !== "string"
      || typeof frame.filePath !== "string"
      || typeof frame.robotSerial !== "string"
      || typeof frame.projectName !== "string"
    ) {
      return undefined;
    }
    // 帧图片已经通过 frame.dataUrl 下发给前端，这里不再重复携带一份 base64，
    // 避免每帧 WebSocket 消息体积翻倍；缩略图由前端复用帧图片生成。
    return frame as unknown as QrMappingCameraCaptureFrameEvent["capturedFrame"];
  } catch {
    return undefined;
  }
};

const readResponseErrorMessage = (error: unknown, fallback: string): string => {
  if (isRecord(error) && typeof error.message === "string" && error.message.trim()) {
    return error.message.trim();
  }
  return fallback;
};

const readPositiveInteger = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isInteger(value) && value > 0 ? value : fallback;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const buildInvalidFramePlaceholder = (active: ActiveCapture): RobotCameraCaptureFrame => ({
  type: "camera_capture_frame",
  sessionId: active.sessionId,
  frameIndex: 0,
  cameraId: active.input.cameraId,
  captureRateFps: active.input.captureRateFps,
  mimeType: "image/jpeg",
  imageBase64: "",
  dataUrl: "",
  width: 0,
  height: 0,
  encoding: "unknown",
  timestampNs: null,
  capturedAt: new Date().toISOString(),
});
