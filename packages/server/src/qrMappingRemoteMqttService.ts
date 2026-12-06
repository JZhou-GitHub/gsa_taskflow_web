import { randomUUID } from "node:crypto";
import type {
  MqttEvent,
  QrMappingBuildMapInput,
  QrMappingDeleteMapInput,
  QrMappingDeleteMapResult,
  QrMappingMapRecord,
  QrMappingPcdPreview,
  QrMappingPcdPreviewInput,
  QrMappingProjectList,
  QrMappingProjectListInput,
  QrMappingProjectPathInput,
  QrMappingProjectPaths,
  QrMappingProjectSnapshot,
  QrMappingProjectSnapshotInput,
} from "@geniestudio/shared";
import { mqttService } from "./mqttService";
import {
  getQrMappingProjectPathRequestTopic,
  getQrMappingProjectPathResponseTopic,
  getQrMappingProjectListRequestTopic,
  getQrMappingProjectListResponseTopic,
  getQrMappingProjectSnapshotRequestTopic,
  getQrMappingProjectSnapshotResponseTopic,
  getQrMappingBuildMapRequestTopic,
  getQrMappingBuildMapResponseTopic,
  getQrMappingDeleteMapRequestTopic,
  getQrMappingDeleteMapResponseTopic,
  getQrMappingPcdPreviewRequestTopic,
  getQrMappingPcdPreviewResponseTopic,
} from "./mqttTopicConfig";

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_IMAGE_LIMIT = 50;
const BUILD_MAP_TIMEOUT_MS = 300_000;
const PCD_PREVIEW_TIMEOUT_MS = 20_000;

type QrMappingResponse = {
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

class QrMappingRemoteMqttService {
  async listProjects(input: QrMappingProjectListInput): Promise<QrMappingProjectList> {
    this.assertConnected();
    if (!input.robotSerial.trim()) {
      throw new Error("请输入机器人 SN");
    }
    const requestTopic = getQrMappingProjectListRequestTopic();
    const responseTopic = getQrMappingProjectListResponseTopic();
    const requestId = randomUUID();

    await mqttService.subscribe(responseTopic);
    const waiter = createWaiter(
      responseTopic,
      requestId,
      readPositiveIntegerEnv("QR_MAPPING_PROJECT_LIST_TIMEOUT_MS", DEFAULT_TIMEOUT_MS),
      parseProjectList,
      "二维码项目列表",
    );
    try {
      await mqttService.publishMessage({
        topic: requestTopic,
        payload: JSON.stringify({
          type: "list_qr_projects",
          requestId,
          replyTopic: responseTopic,
          robotSerial: input.robotSerial.trim(),
          requestedAt: new Date().toISOString(),
        }),
        data: {
          requestId,
          requestType: "list_qr_projects",
          responseTopic,
        },
      });
      return await waiter.promise;
    } catch (error) {
      waiter.cancel();
      throw error;
    }
  }

  async getProjectPath(input: QrMappingProjectPathInput): Promise<QrMappingProjectPaths> {
    this.assertConnected();
    validateProjectInput(input);
    const requestTopic = getQrMappingProjectPathRequestTopic();
    const responseTopic = getQrMappingProjectPathResponseTopic();
    const requestId = randomUUID();

    await mqttService.subscribe(responseTopic);
    const waiter = createWaiter(
      responseTopic,
      requestId,
      readPositiveIntegerEnv("QR_MAPPING_PROJECT_PATH_TIMEOUT_MS", DEFAULT_TIMEOUT_MS),
      parseProjectPaths,
      "二维码建图远端路径",
    );
    try {
      await mqttService.publishMessage({
        topic: requestTopic,
        payload: JSON.stringify({
          type: "get_qr_project_path",
          requestId,
          replyTopic: responseTopic,
          robotSerial: input.robotSerial.trim(),
          projectName: input.projectName.trim(),
          requestedAt: new Date().toISOString(),
        }),
        data: {
          requestId,
          requestType: "get_qr_project_path",
          responseTopic,
        },
      });
      return await waiter.promise;
    } catch (error) {
      waiter.cancel();
      throw error;
    }
  }

  async getProjectSnapshot(
    input: QrMappingProjectSnapshotInput,
  ): Promise<QrMappingProjectSnapshot> {
    this.assertConnected();
    validateProjectInput(input);
    const requestTopic = getQrMappingProjectSnapshotRequestTopic();
    const responseTopic = getQrMappingProjectSnapshotResponseTopic();
    const requestId = randomUUID();
    const imageLimit = readPositiveInteger(input.imageLimit, DEFAULT_IMAGE_LIMIT);

    await mqttService.subscribe(responseTopic);
    const waiter = createWaiter(
      responseTopic,
      requestId,
      readPositiveIntegerEnv("QR_MAPPING_PROJECT_SNAPSHOT_TIMEOUT_MS", DEFAULT_TIMEOUT_MS),
      parseProjectSnapshot,
      "二维码建图项目快照",
    );
    try {
      await mqttService.publishMessage({
        topic: requestTopic,
        payload: JSON.stringify({
          type: "get_qr_project_snapshot",
          requestId,
          replyTopic: responseTopic,
          robotSerial: input.robotSerial.trim(),
          projectName: input.projectName.trim(),
          imageLimit,
          requestedAt: new Date().toISOString(),
        }),
        data: {
          requestId,
          requestType: "get_qr_project_snapshot",
          responseTopic,
        },
      });
      return await waiter.promise;
    } catch (error) {
      waiter.cancel();
      throw error;
    }
  }

  async buildMap(input: QrMappingBuildMapInput): Promise<QrMappingMapRecord> {
    this.assertConnected();
    validateProjectInput(input);
    if (!input.mapName.trim()) {
      throw new Error("请输入建图名称");
    }
    const requestTopic = getQrMappingBuildMapRequestTopic();
    const responseTopic = getQrMappingBuildMapResponseTopic();
    const requestId = randomUUID();

    await mqttService.subscribe(responseTopic);
    const waiter = createWaiter(
      responseTopic,
      requestId,
      readPositiveIntegerEnv("QR_MAPPING_BUILD_MAP_TIMEOUT_MS", BUILD_MAP_TIMEOUT_MS),
      parseMapRecord,
      "二维码建图 SDK",
    );
    try {
      await mqttService.publishMessage({
        topic: requestTopic,
        payload: JSON.stringify({
          type: "build_qr_map",
          requestId,
          replyTopic: responseTopic,
          robotSerial: input.robotSerial.trim(),
          projectName: input.projectName.trim(),
          mapName: input.mapName.trim(),
          cameraId: input.cameraId?.trim() || "hand_left_color",
          markerType: input.markerType.trim(),
          markerSizeMeters: input.markerSizeMeters,
          requestedAt: new Date().toISOString(),
        }),
        data: {
          requestId,
          requestType: "build_qr_map",
          responseTopic,
        },
      });
      return await waiter.promise;
    } catch (error) {
      waiter.cancel();
      throw error;
    }
  }

  async deleteMap(input: QrMappingDeleteMapInput): Promise<QrMappingDeleteMapResult> {
    this.assertConnected();
    validateProjectInput(input);
    if (!input.mapName.trim()) {
      throw new Error("请输入建图名称");
    }
    const requestTopic = getQrMappingDeleteMapRequestTopic();
    const responseTopic = getQrMappingDeleteMapResponseTopic();
    const requestId = randomUUID();

    await mqttService.subscribe(responseTopic);
    const waiter = createWaiter(
      responseTopic,
      requestId,
      DEFAULT_TIMEOUT_MS,
      parseDeleteMapResult,
      "二维码建图删除",
    );
    try {
      await mqttService.publishMessage({
        topic: requestTopic,
        payload: JSON.stringify({
          type: "delete_qr_map",
          requestId,
          replyTopic: responseTopic,
          robotSerial: input.robotSerial.trim(),
          projectName: input.projectName.trim(),
          mapName: input.mapName.trim(),
          requestedAt: new Date().toISOString(),
        }),
        data: {
          requestId,
          requestType: "delete_qr_map",
          responseTopic,
        },
      });
      return await waiter.promise;
    } catch (error) {
      waiter.cancel();
      throw error;
    }
  }

  async readMapPcdPreview(input: QrMappingPcdPreviewInput): Promise<QrMappingPcdPreview> {
    this.assertConnected();
    validateProjectInput(input);
    if (!input.mapName.trim()) {
      throw new Error("请输入建图名称");
    }
    const requestTopic = getQrMappingPcdPreviewRequestTopic();
    const responseTopic = getQrMappingPcdPreviewResponseTopic();
    const requestId = randomUUID();

    await mqttService.subscribe(responseTopic);
    const waiter = createWaiter(
      responseTopic,
      requestId,
      readPositiveIntegerEnv("QR_MAPPING_PCD_PREVIEW_TIMEOUT_MS", PCD_PREVIEW_TIMEOUT_MS),
      parsePcdPreview,
      "二维码 PCD 预览",
    );
    try {
      await mqttService.publishMessage({
        topic: requestTopic,
        payload: JSON.stringify({
          type: "read_qr_pcd_preview",
          requestId,
          replyTopic: responseTopic,
          robotSerial: input.robotSerial.trim(),
          projectName: input.projectName.trim(),
          mapName: input.mapName.trim(),
          maxPoints: input.maxPoints,
          requestedAt: new Date().toISOString(),
        }),
        data: {
          requestId,
          requestType: "read_qr_pcd_preview",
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

export const qrMappingRemoteMqttService = new QrMappingRemoteMqttService();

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
        settle(() => reject(new Error(readResponseErrorMessage(response.error, `${label}读取失败`))));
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

const parseResponse = (payload: string, label: string): QrMappingResponse => {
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

const parseProjectPaths = (value: unknown): QrMappingProjectPaths => {
  if (
    !isRecord(value)
    || value.available !== true
    || value.action !== "get_qr_project_path"
    || typeof value.projectRoot !== "string"
    || typeof value.robotSerial !== "string"
    || typeof value.projectName !== "string"
  ) {
    throw new Error("二维码建图远端路径响应缺少有效 data");
  }
  return value as unknown as QrMappingProjectPaths;
};

const parseProjectSnapshot = (value: unknown): QrMappingProjectSnapshot => {
  if (
    !isRecord(value)
    || value.available !== true
    || value.action !== "get_qr_project_snapshot"
    || typeof value.projectRoot !== "string"
    || !Array.isArray(value.images)
    || !Array.isArray(value.maps)
  ) {
    throw new Error("二维码建图项目快照响应缺少有效 data");
  }
  return value as unknown as QrMappingProjectSnapshot;
};

const parseProjectList = (value: unknown): QrMappingProjectList => {
  if (
    !isRecord(value)
    || value.available !== true
    || value.action !== "list_qr_projects"
    || typeof value.robotSerial !== "string"
    || !Array.isArray(value.projects)
  ) {
    throw new Error("二维码项目列表响应缺少有效 data");
  }
  return value as unknown as QrMappingProjectList;
};

const parseMapRecord = (value: unknown): QrMappingMapRecord => {
  if (
    !isRecord(value)
    || value.available !== true
    || value.action !== "build_qr_map"
    || typeof value.mapName !== "string"
    || typeof value.mapYmlPath !== "string"
  ) {
    throw new Error("二维码建图 SDK 响应缺少有效 data");
  }
  return value as unknown as QrMappingMapRecord;
};

const parseDeleteMapResult = (value: unknown): QrMappingDeleteMapResult => {
  if (
    !isRecord(value)
    || value.available !== true
    || value.action !== "delete_qr_map"
    || typeof value.mapName !== "string"
    || !Array.isArray(value.deletedPaths)
  ) {
    throw new Error("二维码建图删除响应缺少有效 data");
  }
  return {
    mapName: value.mapName,
    deletedPaths: value.deletedPaths.filter((item): item is string => typeof item === "string"),
  };
};

const parsePcdPreview = (value: unknown): QrMappingPcdPreview => {
  if (
    !isRecord(value)
    || value.available !== true
    || value.action !== "read_qr_pcd_preview"
    || typeof value.mapName !== "string"
    || typeof value.filePath !== "string"
    || !Array.isArray(value.points)
  ) {
    throw new Error("二维码 PCD 预览响应缺少有效 data");
  }
  return value as unknown as QrMappingPcdPreview;
};

const validateProjectInput = (input: QrMappingProjectPathInput): void => {
  if (!input.robotSerial.trim()) {
    throw new Error("请输入机器人 SN");
  }
  if (!input.projectName.trim()) {
    throw new Error("请输入项目名称");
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

const readPositiveIntegerEnv = (key: string, fallback: number): number => {
  const value = Number(process.env[key]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
