import { randomUUID } from "node:crypto";
import type {
  MqttEvent,
  PointRecordingCameraPreviewFrameEvent,
  PointRecordingStartCameraPreviewInput,
  PointRecordingStartCameraPreviewResult,
  PointRecordingStopCameraPreviewInput,
  PointRecordingStopCameraPreviewResult,
  RobotCameraCaptureFrame,
  OrgContext,
  RpaasAuthSession,
} from "@geniestudio/shared";
import { mqttService } from "./mqttService";
import { scopeIncludes } from "./auth/scope";
import {
  buildRobotCameraCaptureFrameTopic,
  getRobotCameraCaptureStartRequestTopic,
  getRobotCameraCaptureStartResponseTopic,
  getRobotCameraCaptureStopRequestTopic,
  getRobotCameraCaptureStopResponseTopic,
} from "./mqttTopicConfig";

const START_RESPONSE_TIMEOUT_MS = 15_000;
const STOP_RESPONSE_TIMEOUT_MS = 12_000;
const DEFAULT_PREVIEW_RATE_FPS = 10;
const DEFAULT_GDK_CAMERA_TIMEOUT_MS = 3_000;

type CameraPreviewResponse = {
  type?: unknown;
  requestId?: unknown;
  ok?: unknown;
  data?: unknown;
  error?: unknown;
};

type ActivePreview = {
  auth: RpaasAuthSession;
  sessionId: string;
  frameTopic: string;
  input: Required<PointRecordingStartCameraPreviewInput>;
  responseTopics: Set<string>;
  unsubscribeMessages: () => void;
  frameCount: number;
};

type FrameSink = (event: PointRecordingCameraPreviewFrameEvent) => void;

class PointRecordingPreviewService {
  private active: ActivePreview | null = null;
  private frameSink: FrameSink | null = null;
  private unsubscribeConnection: (() => void) | null = null;

  /** 监听 MQTT 连接状态；掉线/断开时自动回收本地预览会话，避免残留订阅与机器人端取流。 */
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
    input: PointRecordingStartCameraPreviewInput,
    auth: RpaasAuthSession,
  ): Promise<PointRecordingStartCameraPreviewResult> {
    this.assertConnected();
    if (this.active) {
      throw new Error("点位录制相机预览正在运行，请先停止当前预览");
    }

    const normalizedInput = normalizePreviewInput(input);
    const sessionId = randomUUID();
    const requestId = randomUUID();
    const frameTopic = buildRobotCameraCaptureFrameTopic(sessionId);
    const responseTopic = `${getRobotCameraCaptureStartResponseTopic()}/${sessionId}`;

    mqttService.suppressPayloadForTopic(frameTopic);
    await mqttService.subscribe(frameTopic);
    await mqttService.subscribe(responseTopic);

    const active: ActivePreview = {
      auth,
      sessionId,
      frameTopic,
      input: normalizedInput,
      responseTopics: new Set([responseTopic]),
      unsubscribeMessages: () => undefined,
      frameCount: 0,
    };
    active.unsubscribeMessages = mqttService.onMessage((event) => {
      if (event.topic === frameTopic) {
        this.handleFrameEvent(active, event);
      }
    });
    this.active = active;

    const waiter = waitForResponse<PointRecordingStartCameraPreviewResult>(
      responseTopic,
      requestId,
      START_RESPONSE_TIMEOUT_MS,
      parseStartResult,
      "点位录制相机预览启动",
    );

    try {
      await mqttService.publishMessage({
        topic: getRobotCameraCaptureStartRequestTopic(),
        payload: JSON.stringify({
          type: "start_camera_capture",
          requestId,
          replyTopic: responseTopic,
          sessionId,
          frameTopic,
          cameraId: normalizedInput.cameraId,
          captureRateFps: normalizedInput.captureRateFps,
          timeoutMs: normalizedInput.timeoutMs,
          requestedAt: new Date().toISOString(),
        }),
        data: {
          requestId,
          requestType: "point_recording_start_camera_preview",
          sessionId,
          frameTopic,
        },
      });
      return await waiter.promise;
    } catch (error) {
      waiter.cancel();
      this.cleanupActive(active);
      throw error;
    }
  }

  async stop(
    input: PointRecordingStopCameraPreviewInput,
    auth?: RpaasAuthSession,
  ): Promise<PointRecordingStopCameraPreviewResult> {
    this.assertConnected();
    const active = this.active;
    if (!active || active.sessionId !== input.sessionId.trim()) {
      throw new Error("未找到正在运行的点位录制相机预览会话");
    }
    if (auth && !scopeIncludes(auth, {
      tenantId: active.auth.tenantId,
      projectId: active.auth.projectId,
    })) {
      throw new Error("预览会话不存在或无权操作");
    }

    const requestId = randomUUID();
    const responseTopic = `${getRobotCameraCaptureStopResponseTopic()}/${active.sessionId}`;
    await mqttService.subscribe(responseTopic);
    active.responseTopics.add(responseTopic);
    const waiter = waitForResponse<PointRecordingStopCameraPreviewResult>(
      responseTopic,
      requestId,
      STOP_RESPONSE_TIMEOUT_MS,
      parseStopResult,
      "点位录制相机预览停止",
    );

    let stopped = false;
    try {
      await mqttService.publishMessage({
        topic: getRobotCameraCaptureStopRequestTopic(),
        payload: JSON.stringify({
          type: "stop_camera_capture",
          requestId,
          replyTopic: responseTopic,
          sessionId: active.sessionId,
          requestedAt: new Date().toISOString(),
        }),
        data: {
          requestId,
          requestType: "point_recording_stop_camera_preview",
          sessionId: active.sessionId,
        },
      });
      const result = await waiter.promise;
      stopped = true;
      return result;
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

  private handleFrameEvent(active: ActivePreview, event: MqttEvent): void {
    let frame: RobotCameraCaptureFrame;
    try {
      frame = parseFrame(event.payload);
    } catch (error) {
      this.frameSink?.({
        sessionId: active.sessionId,
        frame: buildInvalidFramePlaceholder(active),
        frameCount: active.frameCount,
        error: error instanceof Error ? error.message : "相机预览帧解析失败",
      });
      return;
    }
    if (frame.sessionId !== active.sessionId) {
      return;
    }

    active.frameCount += 1;
    this.frameSink?.({
      sessionId: active.sessionId,
      frame,
      frameCount: active.frameCount,
    });
  }

  private cleanupActive(active: ActivePreview): void {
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

export const pointRecordingPreviewService = new PointRecordingPreviewService();

const normalizePreviewInput = (
  input: PointRecordingStartCameraPreviewInput,
): Required<PointRecordingStartCameraPreviewInput> => {
  const cameraId = input.cameraId.trim();
  if (!cameraId) {
    throw new Error("请选择摄像头");
  }

  const captureRateFps = readPositiveInteger(input.captureRateFps, DEFAULT_PREVIEW_RATE_FPS);
  if (captureRateFps < 1 || captureRateFps > 10) {
    throw new Error("相机预览频率必须在 1~10 FPS");
  }

  return {
    cameraId,
    captureRateFps,
    timeoutMs: readPositiveInteger(input.timeoutMs, DEFAULT_GDK_CAMERA_TIMEOUT_MS),
  };
};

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

const parseResponse = (payload: string): CameraPreviewResponse => {
  const decoded = JSON.parse(payload) as unknown;
  if (!isRecord(decoded)) {
    throw new Error("响应不是 JSON object");
  }
  return decoded;
};

const parseStartResult = (value: unknown): PointRecordingStartCameraPreviewResult => {
  if (
    !isRecord(value)
    || typeof value.sessionId !== "string"
    || typeof value.frameTopic !== "string"
    || typeof value.cameraId !== "string"
    || typeof value.captureRateFps !== "number"
    || typeof value.timeoutMs !== "number"
    || typeof value.startedAt !== "string"
  ) {
    throw new Error("相机预览启动响应缺少有效 data");
  }
  return value as unknown as PointRecordingStartCameraPreviewResult;
};

const parseStopResult = (value: unknown): PointRecordingStopCameraPreviewResult => {
  if (!isRecord(value) || typeof value.sessionId !== "string") {
    throw new Error("相机预览停止响应缺少有效 data.sessionId");
  }
  return value as unknown as PointRecordingStopCameraPreviewResult;
};

const parseFrame = (payload: unknown): RobotCameraCaptureFrame => {
  if (typeof payload !== "string") {
    throw new Error("相机预览帧 payload 缺失");
  }
  const decoded = JSON.parse(payload) as unknown;
  if (
    !isRecord(decoded)
    || decoded.type !== "camera_capture_frame"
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
    throw new Error("相机预览帧响应缺少有效字段");
  }
  return {
    ...(decoded as unknown as RobotCameraCaptureFrame),
    dataUrl: `data:${decoded.mimeType};base64,${decoded.imageBase64}`,
  };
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

const buildInvalidFramePlaceholder = (active: ActivePreview): RobotCameraCaptureFrame => ({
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
