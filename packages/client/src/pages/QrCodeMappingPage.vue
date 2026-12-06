<script setup lang="ts">
import type {
  MqttStatus,
  PointRecordingCameraPreviewFrameEvent,
  PointRecordingStartCameraPreviewResult,
  QrMappingCapturedFrame,
  QrMappingMapRecord,
  QrMappingPcdPreview,
  QrMappingProjectSnapshot,
  QrMappingRemoteImageRecord,
  QrMappingStartCameraCaptureResult,
  RobotCameraCaptureFrame,
} from "@geniestudio/shared";
import { Delete, Link, Refresh, SwitchButton, View, VideoCamera } from "@element-plus/icons-vue";
import { ElMessage, ElMessageBox } from "element-plus";
import * as THREE from "three";
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import LanguageToggle from "@/components/LanguageToggle.vue";
import { useI18n } from "@/i18n";
import {
  normalizeExecutorBrokerUrl,
  readExecutorServerConfig,
  resolveExecutorBrokerUrl,
  storeExecutorBrokerUrl,
} from "@/utils/executorConnection";
import { ensureApi, getErrorMessage, getResultErrorMessage, ipcTimeout } from "@/utils/ipc";

const START_PREVIEW_TIMEOUT_MS = 20_000;
const STOP_PREVIEW_TIMEOUT_MS = 15_000;
const START_CAPTURE_TIMEOUT_MS = 40_000;
const STOP_CAPTURE_TIMEOUT_MS = 15_000;
const BUILD_MAP_TIMEOUT_MS = 300_000;
const GDK_CAMERA_TIMEOUT_MS = 3_000;
const ROBOT_IDENTITY_TIMEOUT_MS = 3_000;
const PREVIEW_CAPTURE_RATE_FPS = 10;
const PCD_PREVIEW_MAX_POINTS = 10_000;
const ROBOT_SERIAL_STORAGE_KEY = "gsa_qr_mapping_robot_serial";
const THUMBNAIL_MAX_SIDE = 160;

type PcdViewerState = {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  points: THREE.Points;
  resizeObserver: ResizeObserver;
  animationFrameId: number;
  cleanupListeners: () => void;
  yaw: number;
  pitch: number;
  distance: number;
  baseDistance: number;
  dragging: boolean;
  lastX: number;
  lastY: number;
};

const storeRobotSerial = (value: string) => {
  try {
    window.localStorage.setItem(ROBOT_SERIAL_STORAGE_KEY, value.trim());
  } catch {
    return;
  }
};

const form = reactive({
  executorAddress: "",
  rootDir: "",
  robotSerial: "",
  projectName: "",
  markerType: "ARUCO_MIP_36h12",
  markerSize: 0.019,
  cameraId: "hand_left_color",
  captureRate: 10,
});

const mqttStatus = ref<MqttStatus | null>(null);
const connecting = ref(false);
const disconnecting = ref(false);
const identityLoading = ref(false);
const lastIdentityError = ref("");
const previewStarting = ref(false);
const previewStopping = ref(false);
const previewSession = ref<PointRecordingStartCameraPreviewResult | null>(null);
const captureStarting = ref(false);
const captureStopping = ref(false);
const captureSession = ref<QrMappingStartCameraCaptureResult | null>(null);
const latestFrame = ref<RobotCameraCaptureFrame | null>(null);
const previewFrameCount = ref(0);
const capturedFrames = ref<QrMappingCapturedFrame[]>([]);
const mapRecords = ref<QrMappingMapRecord[]>([]);
const remoteProjectSnapshot = ref<QrMappingProjectSnapshot | null>(null);
const remoteProjectLoading = ref(false);
const remoteProjectError = ref("");
const savedCount = ref(0);
const lastPreviewError = ref("");
const lastFrameError = ref("");
const buildDialogVisible = ref(false);
const buildingMap = ref(false);
const buildForm = reactive({
  mapName: "",
});
const pcdPreviewVisible = ref(false);
const pcdPreviewLoading = ref(false);
const pcdPreview = ref<QrMappingPcdPreview | null>(null);
const pcdViewerContainerRef = ref<HTMLDivElement | null>(null);
const pcdViewerError = ref("");
let unsubscribeCameraFrames: (() => void) | null = null;
let unsubscribePreviewFrames: (() => void) | null = null;
let pcdViewer: PcdViewerState | null = null;
let pageDisposed = false;
const capturedFrameThumbnailCache = new Map<string, string>();
const { locale, t } = useI18n();

const isConnected = computed(() => mqttStatus.value?.state === "connected");
const connectionLabel = computed(() => (isConnected.value ? t("已连接") : t("未连接")));
const previewing = computed(() => previewSession.value !== null);
const previewBusy = computed(() => previewStarting.value || previewStopping.value);
const capturing = computed(() => captureSession.value !== null);
const captureBusy = computed(() => captureStarting.value || captureStopping.value);
const captureLocked = computed(() => capturing.value || captureBusy.value);
const cameraLive = computed(() => previewing.value || capturing.value);
const liveFps = computed(() => (capturing.value ? form.captureRate : PREVIEW_CAPTURE_RATE_FPS));
const captureCompleted = computed(() => !capturing.value && capturedFrames.value.length > 0);
const capturedCountLabel = computed(() => t("共{count}张图片", { count: capturedFrames.value.length }));
const mapCountLabel = computed(() => t("共{count}个地图", { count: mapRecords.value.length }));
const remoteProjectPathLabel = computed(
  () => remoteProjectSnapshot.value?.projectRoot || t("连接 executor 后按项目名称自动获取"),
);
const remoteProjectStatusLabel = computed(() => {
  if (remoteProjectLoading.value) {
    return t("读取中");
  }
  if (remoteProjectError.value) {
    return t("读取失败");
  }
  const status = remoteProjectSnapshot.value?.projectStatus;
  return status ? t(PROJECT_STATUS_LABELS[status] ?? status) : t("未读取");
});

const remotePathRef = ref<HTMLElement | null>(null);
const remotePathOverflowing = ref(false);

function isTextOverflowing(el: HTMLElement | null | undefined): boolean {
  return Boolean(el) && el!.scrollWidth > el!.clientWidth;
}

function checkPathOverflow(): void {
  remotePathOverflowing.value = isTextOverflowing(remotePathRef.value);
}

const PROJECT_STATUS_LABELS: Record<string, string> = {
  not_found: "新项目",
  empty: "空项目",
  captured: "已有图片",
  mapped: "已建图",
  recording_dirty: "点位草稿待提交",
  recorded: "已录制点位",
  busy: "处理中",
};

const cameraOptions = [
  { label: "左手彩色相机", value: "hand_left_color" },
  { label: "右手彩色相机", value: "hand_right_color" },
  { label: "头部彩色相机", value: "head_color" },
];

const markerOptions = [
  { label: "ARUCO_MIP_36h12", value: "ARUCO_MIP_36h12" },
  { label: "ARUCO_4X4_50", value: "ARUCO_4X4_50" },
  { label: "ARUCO_5X5_100", value: "ARUCO_5X5_100" },
];

const refreshConnectionStatus = async () => {
  const mqttApi = ensureApi(window.mqttApi, "mqttApi", false);
  if (!mqttApi) {
    return;
  }
  const result = await mqttApi.getStatus();
  if (result.ok) {
    mqttStatus.value = result.data;
    if (!form.executorAddress.trim()) {
      form.executorAddress = result.data.state === "connected" && result.data.brokerUrl
        ? result.data.brokerUrl
        : resolveExecutorBrokerUrl((await readExecutorServerConfig())?.brokerUrl).brokerUrl;
    }
    if (result.data.state === "connected") {
      void (async () => {
        await refreshRobotIdentity({ silent: true });
        await loadProjectData();
        await startPreviewIfReady({ silent: true });
      })();
    } else {
      form.robotSerial = "";
      remoteProjectSnapshot.value = null;
      remoteProjectError.value = "";
    }
  }
};

const connectExecutor = async () => {
  const mqttApi = ensureApi(window.mqttApi, "mqttApi");
  if (!mqttApi) {
    return;
  }
  if (!form.executorAddress.trim()) {
    ElMessage.warning(t("请输入 Executor 地址"));
    return;
  }

  connecting.value = true;
  const brokerUrl = normalizeExecutorBrokerUrl(form.executorAddress);
  try {
    if (previewSession.value && !(await stopPreview({ silent: true }))) {
      resetPreviewState();
    }
    const result = await ipcTimeout(
      t("连接 Executor"),
      mqttApi.connect({
        mode: "mqtt",
        brokerUrl,
        clientId: "ansrobex-studio-qr-mapping",
      }),
      10_000,
      t("请确认 MQTT broker 可访问"),
    );
    if (result.ok) {
      mqttStatus.value = result.data;
      form.executorAddress = brokerUrl;
      storeExecutorBrokerUrl(brokerUrl);
      ElMessage.success(t("Executor 已连接"));
      await refreshRobotIdentity({ silent: false });
      await loadProjectData();
      await startPreviewIfReady();
    } else {
      ElMessage.error(getResultErrorMessage(result));
    }
  } catch (error) {
    ElMessage.error(getErrorMessage(error, t("Executor 连接失败")));
  } finally {
    connecting.value = false;
  }
};

const disconnectExecutor = async () => {
  const mqttApi = ensureApi(window.mqttApi, "mqttApi");
  if (!mqttApi) {
    return;
  }

  disconnecting.value = true;
  try {
    // 断开前先停止机器人端的采集和预览会话，避免断开后机器人仍持续录帧/取流。
    if (captureSession.value) {
      await stopCapture({ silent: true });
    }
    if (previewSession.value && !(await stopPreview({ silent: true }))) {
      resetPreviewState();
    }
    const result = await ipcTimeout(
      t("断开连接"),
      mqttApi.disconnect(),
      10_000,
      t("请确认 MQTT broker 可访问"),
    );
    if (!result.ok) {
      ElMessage.error(getResultErrorMessage(result));
      await refreshConnectionStatus();
      return;
    }
    mqttStatus.value = result.data;
    ElMessage.success(t("Executor 已断开"));
    form.robotSerial = "";
    remoteProjectSnapshot.value = null;
    remoteProjectError.value = "";
  } catch (error) {
    ElMessage.error(getErrorMessage(error, t("断开失败")));
    await refreshConnectionStatus();
  } finally {
    disconnecting.value = false;
  }
};

const refreshRobotIdentity = async (options: { silent?: boolean } = {}): Promise<boolean> => {
  const robotApi = ensureApi(window.robotApi, "robotApi", !options.silent);
  if (!robotApi || !isConnected.value) {
    return false;
  }

  identityLoading.value = true;
  lastIdentityError.value = "";
  try {
    const result = await ipcTimeout(
      t("机器人身份读取"),
      robotApi.getRobotIdentity({ timeoutMs: ROBOT_IDENTITY_TIMEOUT_MS }),
      10_000,
      t("请确认 executor 在线且 GDK 可用"),
    );
    if (!result.ok) {
      lastIdentityError.value = getResultErrorMessage(result);
      if (!options.silent) {
        ElMessage.warning(lastIdentityError.value);
      }
      return false;
    }

    const serial = readIdentitySerial(result.data);
    if (!serial) {
      lastIdentityError.value = t("机器人身份响应未包含有效 SN");
      if (!options.silent) {
        ElMessage.warning(lastIdentityError.value);
      }
      return false;
    }

    const previous = form.robotSerial.trim();
    form.robotSerial = serial;
    storeRobotSerial(serial);
    if (!options.silent && previous !== serial) {
      ElMessage.success(t("已自动识别机器人 SN：{sn}", { sn: serial }));
    }
    return true;
  } catch (error) {
    lastIdentityError.value = getErrorMessage(error, t("机器人身份读取失败"));
    if (!options.silent) {
      ElMessage.warning(lastIdentityError.value);
    }
    return false;
  } finally {
    identityLoading.value = false;
  }
};

const readIdentitySerial = (identity: { robotSerial?: string; suggestedRobotSerial?: string; robotAid?: string }): string =>
  (identity.robotSerial || identity.suggestedRobotSerial || identity.robotAid || "").trim();

const loadProjectData = async () => {
  await loadRemoteProjectSnapshot();
};

const loadRemoteProjectSnapshot = async (): Promise<boolean> => {
  const qrMappingApi = ensureApi(window.qrMappingApi, "qrMappingApi", false);
  if (!qrMappingApi || !isConnected.value || !form.robotSerial.trim() || !form.projectName.trim()) {
    remoteProjectSnapshot.value = null;
    remoteProjectError.value = "";
    return false;
  }

  remoteProjectLoading.value = true;
  remoteProjectError.value = "";
  try {
    const result = await qrMappingApi.getProjectSnapshot({
      robotSerial: form.robotSerial,
      projectName: form.projectName,
      imageLimit: 80,
    });
    if (!result.ok) {
      remoteProjectError.value = getResultErrorMessage(result);
      return false;
    }
    remoteProjectSnapshot.value = result.data;
    rememberCapturedFrameThumbnails(capturedFrames.value);
    capturedFrames.value = result.data.images.map((image) => toCapturedFrame(result.data, image));
    rememberCapturedFrameThumbnails(capturedFrames.value);
    mapRecords.value = result.data.maps;
    return true;
  } catch (error) {
    remoteProjectError.value = getErrorMessage(error, t("二维码建图项目快照读取失败"));
    return false;
  } finally {
    remoteProjectLoading.value = false;
  }
};

const toCapturedFrame = (
  snapshot: QrMappingProjectSnapshot,
  image: QrMappingRemoteImageRecord,
): QrMappingCapturedFrame => ({
  id: image.remotePath,
  robotSerial: snapshot.robotSerial,
  projectName: snapshot.projectName,
  cameraId: String(snapshot.manifest?.cameraId ?? form.cameraId),
  markerType: String(snapshot.manifest?.markerType ?? form.markerType),
  markerSizeMeters: Number(snapshot.manifest?.markerSizeMeters ?? form.markerSize),
  captureRateFps: Number(snapshot.manifest?.captureRateFps ?? form.captureRate),
  fileName: image.fileName,
  filePath: image.remotePath,
  mimeType: image.fileName.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg",
  width: 0,
  height: 0,
  timestampNs: image.timestampMs ?? null,
  capturedAt: image.updatedAt ?? "",
  thumbnailDataUrl: image.thumbnailDataUrl ?? readCachedRemoteImageThumbnail(snapshot, image),
});

/** 将帧图片压缩成小尺寸缩略图，避免采集列表保留大量原始 base64 图片。 */
const createThumbnailDataUrl = (source: string): Promise<string | undefined> =>
  new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      try {
        const scale = Math.min(1, THUMBNAIL_MAX_SIDE / Math.max(image.width, image.height));
        const width = Math.max(1, Math.round(image.width * scale));
        const height = Math.max(1, Math.round(image.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) {
          resolve(undefined);
          return;
        }
        context.drawImage(image, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", 0.72));
      } catch {
        resolve(undefined);
      }
    };
    image.onerror = () => resolve(undefined);
    image.src = source;
  });

const rememberCapturedFrameThumbnails = (frames: QrMappingCapturedFrame[]) => {
  for (const frame of frames) {
    if (!frame.thumbnailDataUrl) {
      continue;
    }
    for (const key of buildCapturedFrameThumbnailKeys(frame)) {
      capturedFrameThumbnailCache.set(key, frame.thumbnailDataUrl);
    }
  }
};

const readCachedRemoteImageThumbnail = (
  snapshot: QrMappingProjectSnapshot,
  image: QrMappingRemoteImageRecord,
): string | undefined => {
  for (const key of buildRemoteImageThumbnailKeys(snapshot, image)) {
    const thumbnail = capturedFrameThumbnailCache.get(key);
    if (thumbnail) {
      return thumbnail;
    }
  }
  return undefined;
};

const buildCapturedFrameThumbnailKeys = (frame: QrMappingCapturedFrame): string[] => {
  const identity = `${frame.robotSerial}/${frame.projectName}`;
  return [frame.filePath, frame.fileName, frame.id]
    .filter((value): value is string => Boolean(value))
    .map((value) => `${identity}/${value}`);
};

const buildRemoteImageThumbnailKeys = (
  snapshot: QrMappingProjectSnapshot,
  image: QrMappingRemoteImageRecord,
): string[] => {
  const identity = `${snapshot.robotSerial}/${snapshot.projectName}`;
  return [image.remotePath, image.fileName]
    .filter((value): value is string => Boolean(value))
    .map((value) => `${identity}/${value}`);
};

const handleRobotSerialBlur = async () => {
  storeRobotSerial(form.robotSerial);
  await loadProjectData();
};

const handleCameraChange = async () => {
  if (capturing.value) {
    return;
  }
  latestFrame.value = null;
  previewFrameCount.value = 0;
  if (previewSession.value) {
    await stopPreview({ silent: true });
  }
  await startPreviewIfReady({ silent: true });
};

const startPreviewIfReady = async (options: { silent?: boolean } = {}): Promise<boolean> => {
  if (
    pageDisposed
    || !isConnected.value
    || captureSession.value
    || previewSession.value
    || previewBusy.value
  ) {
    return Boolean(previewSession.value);
  }
  const pointRecordingApi = ensureApi(
    window.pointRecordingApi,
    "pointRecordingApi",
    !options.silent,
  );
  if (!pointRecordingApi) {
    return false;
  }

  previewStarting.value = true;
  lastPreviewError.value = "";
  try {
    const result = await ipcTimeout(
      t("二维码建图相机预览启动"),
      pointRecordingApi.startCameraPreview({
        cameraId: form.cameraId,
        captureRateFps: PREVIEW_CAPTURE_RATE_FPS,
        timeoutMs: GDK_CAMERA_TIMEOUT_MS,
      }),
      START_PREVIEW_TIMEOUT_MS,
      t("请确认 executor 在线且 G2 相机可用"),
    );
    if (!result.ok) {
      if (!options.silent) {
        ElMessage.error(getResultErrorMessage(result));
      }
      return false;
    }
    if (pageDisposed) {
      await pointRecordingApi.stopCameraPreview({ sessionId: result.data.sessionId });
      return false;
    }
    previewSession.value = result.data;
    return true;
  } catch (error) {
    if (!options.silent) {
      ElMessage.error(getErrorMessage(error, t("二维码建图相机预览启动失败")));
    }
    return false;
  } finally {
    previewStarting.value = false;
  }
};

const stopPreview = async (
  options: { silent?: boolean; clearFrame?: boolean } = {},
): Promise<boolean> => {
  const session = previewSession.value;
  if (!session) {
    return true;
  }
  const pointRecordingApi = ensureApi(
    window.pointRecordingApi,
    "pointRecordingApi",
    !options.silent,
  );
  if (!pointRecordingApi) {
    return false;
  }

  previewStopping.value = true;
  try {
    const result = await ipcTimeout(
      t("二维码建图相机预览停止"),
      pointRecordingApi.stopCameraPreview({ sessionId: session.sessionId }),
      STOP_PREVIEW_TIMEOUT_MS,
      t("请确认 executor 在线，必要时稍后重试"),
    );
    if (!result.ok) {
      if (!options.silent) {
        ElMessage.error(getResultErrorMessage(result));
      }
      return false;
    }
    resetPreviewState(options.clearFrame !== false);
    return true;
  } catch (error) {
    if (!options.silent) {
      ElMessage.error(getErrorMessage(error, t("二维码建图相机预览停止失败")));
    }
    return false;
  } finally {
    previewStopping.value = false;
  }
};

const resetPreviewState = (clearFrame = true) => {
  previewSession.value = null;
  previewFrameCount.value = 0;
  if (clearFrame && !capturing.value) {
    latestFrame.value = null;
  }
};

const startCapture = async () => {
  const qrMappingApi = ensureApi(window.qrMappingApi, "qrMappingApi");
  if (!qrMappingApi) {
    return;
  }
  if (!validateCaptureForm()) {
    return;
  }

  captureStarting.value = true;
  latestFrame.value = null;
  savedCount.value = 0;
  lastFrameError.value = "";
  storeRobotSerial(form.robotSerial);
  const shouldRestartPreview = Boolean(previewSession.value);
  let started = false;
  try {
    if (shouldRestartPreview) {
      const stopped = await stopPreview({ silent: true, clearFrame: false });
      if (!stopped) {
        resetPreviewState(false);
      }
    }
    const result = await ipcTimeout(
      t("相机连续采集启动"),
      qrMappingApi.startCameraCapture({
        rootDir: form.rootDir,
        robotSerial: form.robotSerial,
        projectName: form.projectName,
        cameraId: form.cameraId,
        markerType: form.markerType,
        markerSizeMeters: form.markerSize,
        captureRateFps: form.captureRate,
        timeoutMs: GDK_CAMERA_TIMEOUT_MS,
      }),
      START_CAPTURE_TIMEOUT_MS,
      t("请确认 executor 在线且 G2 相机可用"),
    );
    if (!result.ok) {
      ElMessage.error(getResultErrorMessage(result));
      return;
    }
    captureSession.value = result.data;
    started = true;
    ElMessage.success(t("连续采集已启动"));
  } catch (error) {
    ElMessage.error(getErrorMessage(error, t("相机连续采集启动失败")));
  } finally {
    captureStarting.value = false;
    if (!started && shouldRestartPreview && !pageDisposed) {
      void startPreviewIfReady({ silent: true });
    }
  }
};

const stopCapture = async (options: { silent?: boolean } = {}) => {
  const session = captureSession.value;
  if (!session) {
    return;
  }
  const qrMappingApi = ensureApi(window.qrMappingApi, "qrMappingApi", !options.silent);
  if (!qrMappingApi) {
    return;
  }

  captureStopping.value = true;
  try {
    const result = await ipcTimeout(
      t("相机连续采集停止"),
      qrMappingApi.stopCameraCapture({ sessionId: session.sessionId }),
      STOP_CAPTURE_TIMEOUT_MS,
      t("请确认 executor 在线，必要时稍后重试结束采集"),
    );
    if (!result.ok) {
      if (!options.silent) {
        ElMessage.error(getResultErrorMessage(result));
      }
      return;
    }
    const reportedSavedCount = result.data.framesSaved ?? savedCount.value;
    captureSession.value = null;
    await loadProjectData();
    const refreshedSavedCount = remoteProjectSnapshot.value?.imageCount ?? capturedFrames.value.length;
    savedCount.value = Math.max(reportedSavedCount, refreshedSavedCount);
    if (!options.silent) {
      ElMessage.success(t("采集已结束，共保存 {count} 张图片", { count: savedCount.value }));
    }
    if (!pageDisposed) {
      void startPreviewIfReady({ silent: true });
    }
  } catch (error) {
    if (!options.silent) {
      ElMessage.error(getErrorMessage(error, t("相机连续采集停止失败")));
    }
  } finally {
    captureStopping.value = false;
  }
};

const toggleCapture = async () => {
  if (capturing.value) {
    await stopCapture();
    return;
  }
  await startCapture();
};

const restartCapture = async () => {
  await startCapture();
};

const openBuildDialog = () => {
  if (!validateCaptureForm()) {
    return;
  }
  if (capturedFrames.value.length === 0) {
    ElMessage.warning(t("请先完成图片采集"));
    return;
  }
  buildForm.mapName = buildForm.mapName || form.projectName.trim();
  buildDialogVisible.value = true;
};

const buildMap = async () => {
  const qrMappingApi = ensureApi(window.qrMappingApi, "qrMappingApi");
  if (!qrMappingApi) {
    return;
  }
  if (!buildForm.mapName.trim()) {
    ElMessage.warning(t("请输入建图名称"));
    return;
  }

  buildingMap.value = true;
  try {
    const result = await ipcTimeout(
      t("二维码开始建图"),
      qrMappingApi.buildMap({
        rootDir: form.rootDir,
        robotSerial: form.robotSerial,
        projectName: form.projectName,
        mapName: buildForm.mapName,
        calibrationFilePath: "",
        cameraId: form.cameraId,
        markerType: form.markerType,
        markerSizeMeters: form.markerSize,
      }),
      BUILD_MAP_TIMEOUT_MS,
      t("请确认 executor 在线且 Ubuntu 侧已配置二维码建图 SDK"),
    );
    if (!result.ok) {
      ElMessage.error(getResultErrorMessage(result));
      return;
    }
    buildDialogVisible.value = false;
    ElMessage.success(t("建图成功：{name}", { name: result.data.mapName }));
    await loadProjectData();
  } catch (error) {
    ElMessage.error(getErrorMessage(error, t("二维码建图失败")));
  } finally {
    buildingMap.value = false;
  }
};

const deleteMap = async (record: QrMappingMapRecord) => {
  const qrMappingApi = ensureApi(window.qrMappingApi, "qrMappingApi");
  if (!qrMappingApi) {
    return;
  }
  try {
    await ElMessageBox.confirm(t("确认删除建图结果「{name}」？", { name: record.mapName }), t("删除建图"), {
      confirmButtonText: t("删除"),
      cancelButtonText: t("取消"),
      type: "warning",
    });
  } catch {
    return;
  }
  const result = await qrMappingApi.deleteMap({
    rootDir: form.rootDir,
    robotSerial: form.robotSerial,
    projectName: form.projectName,
    mapName: record.mapName,
  });
  if (!result.ok) {
    ElMessage.error(getResultErrorMessage(result));
    return;
  }
  ElMessage.success(t("建图结果已删除"));
  await loadProjectData();
};

const previewMapPcd = async (record: QrMappingMapRecord) => {
  const qrMappingApi = ensureApi(window.qrMappingApi, "qrMappingApi");
  if (!qrMappingApi) {
    return;
  }
  if (!record.pcdPath) {
    ElMessage.warning(t("该建图结果没有 PCD 文件"));
    return;
  }
  pcdPreviewLoading.value = true;
  pcdPreviewVisible.value = true;
  pcdPreview.value = null;
  destroyPcdViewer();
  const result = await qrMappingApi.readMapPcdPreview({
    rootDir: form.rootDir,
    robotSerial: form.robotSerial,
    projectName: form.projectName,
    mapName: record.mapName,
    maxPoints: PCD_PREVIEW_MAX_POINTS,
  });
  pcdPreviewLoading.value = false;
  if (!result.ok) {
    ElMessage.error(getResultErrorMessage(result));
    return;
  }
  pcdPreview.value = result.data;
};

const reloadPcdPreview = async () => {
  const current = pcdPreview.value;
  if (!current) {
    return;
  }
  const qrMappingApi = ensureApi(window.qrMappingApi, "qrMappingApi");
  if (!qrMappingApi) {
    return;
  }
  pcdPreviewLoading.value = true;
  pcdPreviewVisible.value = true;
  pcdPreview.value = null;
  destroyPcdViewer();
  const result = await qrMappingApi.readMapPcdPreview({
    rootDir: form.rootDir,
    robotSerial: form.robotSerial,
    projectName: form.projectName,
    mapName: current.mapName,
    maxPoints: PCD_PREVIEW_MAX_POINTS,
  });
  pcdPreviewLoading.value = false;
  if (!result.ok) {
    ElMessage.error(getResultErrorMessage(result));
    return;
  }
  pcdPreview.value = result.data;
};

const validateCaptureForm = (): boolean => {
  if (!isConnected.value) {
    ElMessage.warning(t("请先连接 Executor"));
    return false;
  }
  if (!form.robotSerial.trim()) {
    ElMessage.warning(t("请输入机器人 SN"));
    return false;
  }
  if (!form.projectName.trim()) {
    ElMessage.warning(t("请输入项目名称"));
    return false;
  }
  if (!form.cameraId.trim()) {
    ElMessage.warning(t("请选择相机"));
    return false;
  }
  if (!Number.isFinite(form.markerSize) || form.markerSize <= 0) {
    ElMessage.warning(t("二维码尺寸必须大于 0"));
    return false;
  }
  if (!Number.isInteger(form.captureRate) || form.captureRate < 1 || form.captureRate > 10) {
    ElMessage.warning(t("采集频率必须在 1~10 FPS"));
    return false;
  }
  return true;
};

const handleCameraPreviewFrame = (event: PointRecordingCameraPreviewFrameEvent) => {
  if (
    !previewSession.value
    || captureSession.value
    || event.sessionId !== previewSession.value.sessionId
  ) {
    return;
  }
  if (event.frame.dataUrl) {
    latestFrame.value = event.frame;
  }
  previewFrameCount.value = event.frameCount;
  if (event.error) {
    const translatedError = t(event.error);
    if (translatedError !== lastPreviewError.value) {
      lastPreviewError.value = translatedError;
      ElMessage.error(translatedError);
    }
  }
};

const handleCameraCaptureFrame = (event: {
  sessionId: string;
  frame: RobotCameraCaptureFrame;
  capturedFrame?: QrMappingCapturedFrame;
  savedCount: number;
  error?: string;
}) => {
  if (!captureSession.value || event.sessionId !== captureSession.value.sessionId) {
    return;
  }
  if (event.frame.dataUrl) {
    latestFrame.value = event.frame;
  }
  savedCount.value = event.savedCount;
  if (event.capturedFrame) {
    const capturedFrame: QrMappingCapturedFrame = event.capturedFrame;
    // 先入列表，缩略图异步生成后回填，避免采集时列表卡顿。
    capturedFrames.value = [
      capturedFrame,
      ...capturedFrames.value.filter((frame) => frame.id !== capturedFrame.id),
    ];
    const thumbnailSource = capturedFrame.thumbnailDataUrl || event.frame.dataUrl;
    if (thumbnailSource) {
      void createThumbnailDataUrl(thumbnailSource).then((thumbnail) => {
        if (!thumbnail) {
          return;
        }
        const target = capturedFrames.value.find((frame) => frame.id === capturedFrame.id);
        if (target) {
          target.thumbnailDataUrl = thumbnail;
        }
        for (const key of buildCapturedFrameThumbnailKeys(capturedFrame)) {
          capturedFrameThumbnailCache.set(key, thumbnail);
        }
      });
    } else {
      rememberCapturedFrameThumbnails([capturedFrame]);
    }
  }
  if (event.error) {
    const translatedError = t(event.error);
    if (translatedError !== lastFrameError.value) {
      lastFrameError.value = translatedError;
      ElMessage.error(translatedError);
    }
  }
};

const formatTime = (value: string): string =>
  new Intl.DateTimeFormat(locale.value, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date(value));

const formatMetric = (value: number | undefined, digits = 2): string =>
  typeof value === "number" && Number.isFinite(value) ? value.toFixed(digits) : "-";

const initializePcdViewer = () => {
  destroyPcdViewer();
  pcdViewerError.value = "";
  const container = pcdViewerContainerRef.value;
  const preview = pcdPreview.value;
  if (!container || !preview) {
    return;
  }
  if (preview.points.length === 0) {
    pcdViewerError.value = t("PCD 文件没有可预览点");
    return;
  }

  try {
    const bounds = computePointBounds(preview.points);
    const center = new THREE.Vector3(
      0.5 * (bounds.minX + bounds.maxX),
      0.5 * (bounds.minY + bounds.maxY),
      0.5 * (bounds.minZ + bounds.maxZ),
    );
    const radius = Math.max(
      ...preview.points.map((point) =>
        new THREE.Vector3(point.x - center.x, point.y - center.y, point.z - center.z).length(),
      ),
      0.04,
    );
    const geometry = new THREE.BufferGeometry();
    const positions = new Float32Array(preview.points.length * 3);
    const colors = new Float32Array(preview.points.length * 3);
    const zSpan = Math.max(bounds.maxZ - bounds.minZ, 1e-6);

    preview.points.forEach((point, index) => {
      positions[index * 3] = point.x - center.x;
      positions[index * 3 + 1] = point.y - center.y;
      positions[index * 3 + 2] = point.z - center.z;
      const zRatio = (point.z - bounds.minZ) / zSpan;
      const color = new THREE.Color().setHSL(0.58 - zRatio * 0.22, 0.76, 0.44);
      colors[index * 3] = color.r;
      colors[index * 3 + 1] = color.g;
      colors[index * 3 + 2] = color.b;
    });
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geometry.computeBoundingSphere();

    const material = new THREE.PointsMaterial({
      size: Math.max(radius * 0.035, 0.006),
      sizeAttenuation: true,
      vertexColors: true,
    });
    const points = new THREE.Points(geometry, material);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#ffffff");
    scene.add(points);

    const grid = new THREE.GridHelper(radius * 2.4, 8, "#d0d7e2", "#e4e9f2");
    grid.rotation.x = Math.PI / 2;
    scene.add(grid);
    const axes = new THREE.AxesHelper(radius * 0.9);
    scene.add(axes);

    const camera = new THREE.PerspectiveCamera(45, 1, 0.001, radius * 80);
    camera.up.set(0, 0, 1);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.domElement.className = "qr-pcd-webgl-canvas";
    container.replaceChildren(renderer.domElement);

    const baseDistance = radius * 3.2;
    const viewer: PcdViewerState = {
      renderer,
      scene,
      camera,
      points,
      resizeObserver: new ResizeObserver(() => resizePcdViewer(viewer)),
      animationFrameId: 0,
      cleanupListeners: () => undefined,
      yaw: -0.72,
      pitch: 0.58,
      distance: baseDistance,
      baseDistance,
      dragging: false,
      lastX: 0,
      lastY: 0,
    };
    viewer.cleanupListeners = bindPcdViewerControls(viewer);
    viewer.resizeObserver.observe(container);
    pcdViewer = viewer;
    resizePcdViewer(viewer);
    updatePcdCamera(viewer);
    renderPcdViewer(viewer);
  } catch (error) {
    pcdViewerError.value = getErrorMessage(error, t("PCD 预览初始化失败"));
    destroyPcdViewer();
  }
};

const computePointBounds = (points: QrMappingPcdPreview["points"]) => {
  if (points.length === 0) {
    return {
      minX: 0,
      maxX: 0,
      minY: 0,
      maxY: 0,
      minZ: 0,
      maxZ: 0,
    };
  }
  return {
    minX: Math.min(...points.map((point) => point.x)),
    maxX: Math.max(...points.map((point) => point.x)),
    minY: Math.min(...points.map((point) => point.y)),
    maxY: Math.max(...points.map((point) => point.y)),
    minZ: Math.min(...points.map((point) => point.z)),
    maxZ: Math.max(...points.map((point) => point.z)),
  };
};

const bindPcdViewerControls = (viewer: PcdViewerState): (() => void) => {
  const canvas = viewer.renderer.domElement;
  const handlePointerDown = (event: PointerEvent) => {
    viewer.dragging = true;
    viewer.lastX = event.clientX;
    viewer.lastY = event.clientY;
    canvas.setPointerCapture(event.pointerId);
  };
  const handlePointerMove = (event: PointerEvent) => {
    if (!viewer.dragging) {
      return;
    }
    const dx = event.clientX - viewer.lastX;
    const dy = event.clientY - viewer.lastY;
    viewer.lastX = event.clientX;
    viewer.lastY = event.clientY;
    viewer.yaw -= dx * 0.008;
    viewer.pitch = clamp(viewer.pitch + dy * 0.008, -1.35, 1.35);
    updatePcdCamera(viewer);
  };
  const handlePointerUp = (event: PointerEvent) => {
    viewer.dragging = false;
    if (canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
  };
  const handleWheel = (event: WheelEvent) => {
    event.preventDefault();
    viewer.distance = clamp(
      viewer.distance * Math.exp(event.deltaY * 0.001),
      viewer.baseDistance * 0.18,
      viewer.baseDistance * 8,
    );
    updatePcdCamera(viewer);
  };
  canvas.addEventListener("pointerdown", handlePointerDown);
  canvas.addEventListener("pointermove", handlePointerMove);
  canvas.addEventListener("pointerup", handlePointerUp);
  canvas.addEventListener("pointercancel", handlePointerUp);
  canvas.addEventListener("wheel", handleWheel, { passive: false });
  return () => {
    canvas.removeEventListener("pointerdown", handlePointerDown);
    canvas.removeEventListener("pointermove", handlePointerMove);
    canvas.removeEventListener("pointerup", handlePointerUp);
    canvas.removeEventListener("pointercancel", handlePointerUp);
    canvas.removeEventListener("wheel", handleWheel);
  };
};

const updatePcdCamera = (viewer: PcdViewerState) => {
  const x = viewer.distance * Math.cos(viewer.pitch) * Math.sin(viewer.yaw);
  const y = -viewer.distance * Math.cos(viewer.pitch) * Math.cos(viewer.yaw);
  const z = viewer.distance * Math.sin(viewer.pitch);
  viewer.camera.position.set(x, y, z);
  viewer.camera.lookAt(0, 0, 0);
  viewer.camera.updateProjectionMatrix();
};

const resizePcdViewer = (viewer: PcdViewerState) => {
  const container = pcdViewerContainerRef.value;
  if (!container) {
    return;
  }
  const rect = container.getBoundingClientRect();
  const width = Math.max(Math.floor(rect.width), 1);
  const height = Math.max(Math.floor(rect.height), 1);
  viewer.renderer.setSize(width, height, false);
  viewer.camera.aspect = width / height;
  viewer.camera.updateProjectionMatrix();
};

const renderPcdViewer = (viewer: PcdViewerState) => {
  viewer.renderer.render(viewer.scene, viewer.camera);
  viewer.animationFrameId = window.requestAnimationFrame(() => renderPcdViewer(viewer));
};

const resetPcdViewer = () => {
  if (!pcdViewer) {
    return;
  }
  pcdViewer.yaw = -0.72;
  pcdViewer.pitch = 0.58;
  pcdViewer.distance = pcdViewer.baseDistance;
  updatePcdCamera(pcdViewer);
};

const destroyPcdViewer = () => {
  if (!pcdViewer) {
    return;
  }
  window.cancelAnimationFrame(pcdViewer.animationFrameId);
  pcdViewer.resizeObserver.disconnect();
  pcdViewer.cleanupListeners();
  pcdViewer.scene.traverse((object) => {
    const mesh = object as THREE.Object3D & {
      geometry?: THREE.BufferGeometry;
      material?: THREE.Material | THREE.Material[];
    };
    mesh.geometry?.dispose();
    const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    materials.forEach((material) => material.dispose());
  });
  pcdViewer.renderer.dispose();
  pcdViewer.renderer.forceContextLoss();
  pcdViewer.renderer.domElement.remove();
  pcdViewer = null;
};

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

watch(
  [pcdPreviewVisible, pcdPreview],
  async () => {
    if (pcdPreviewVisible.value && pcdPreview.value && !pcdPreviewLoading.value) {
      await nextTick();
      initializePcdViewer();
      return;
    }
    if (!pcdPreviewVisible.value) {
      destroyPcdViewer();
    }
  },
  { flush: "post" },
);

watch(pcdPreviewLoading, async (loading) => {
  if (!loading && pcdPreviewVisible.value && pcdPreview.value) {
    await nextTick();
    initializePcdViewer();
  }
});

onMounted(() => {
  const qrMappingApi = ensureApi(window.qrMappingApi, "qrMappingApi", false);
  unsubscribeCameraFrames = qrMappingApi?.onCameraCaptureFrame(handleCameraCaptureFrame) ?? null;
  const pointRecordingApi = ensureApi(window.pointRecordingApi, "pointRecordingApi", false);
  unsubscribePreviewFrames = pointRecordingApi?.onCameraPreviewFrame(handleCameraPreviewFrame) ?? null;
  void refreshConnectionStatus();
  void loadProjectData();
  void nextTick(checkPathOverflow);
  window.addEventListener("resize", checkPathOverflow);
});

onBeforeUnmount(() => {
  pageDisposed = true;
  unsubscribeCameraFrames?.();
  unsubscribeCameraFrames = null;
  unsubscribePreviewFrames?.();
  unsubscribePreviewFrames = null;
  destroyPcdViewer();
  window.removeEventListener("resize", checkPathOverflow);
  void stopCapture({ silent: true });
  void stopPreview({ silent: true });
});

watch(
  () => remoteProjectPathLabel.value,
  () => {
    void nextTick(checkPathOverflow);
  },
);
</script>

<template>
  <section class="qr-mapping-page">
    <header class="qr-titlebar">
      <h1>{{ t("二维码建图") }}</h1>
      <LanguageToggle />
    </header>
    <div class="qr-warning">
      <span class="qr-warning-mark">!</span>
      <span>{{ t("同一地图需固定相机，禁止中途切换｜每个采集点位至少保证3个二维码同时在视野内｜移动后相邻二维码需同时可见，确保地图连续") }}</span>
    </div>

    <div class="qr-workspace">
      <aside class="qr-side-panel">
        <section class="qr-panel-section">
          <h2>{{ t("连接 Executor") }}</h2>
          <div class="qr-inline-row">
            <el-input
              v-model="form.executorAddress"
              size="small"
              :placeholder="t('请输入 Executor 地址，例如 192.168.1.20:1883')"
              clearable
              :disabled="captureLocked"
            />
            <el-button
              v-if="!isConnected"
              type="primary"
              size="small"
              :icon="Link"
              :loading="connecting"
              :disabled="captureLocked"
              @click="connectExecutor"
            >
              {{ t("连接") }}
            </el-button>
            <el-button
              v-else
              size="small"
              :icon="SwitchButton"
              :loading="disconnecting"
              :disabled="captureLocked"
              @click="disconnectExecutor"
            >
              {{ t("断开") }}
            </el-button>
          </div>
        </section>

        <section class="qr-panel-section">
          <h2>{{ t("采集设置") }}</h2>
          <el-form label-position="top" size="small" class="qr-form" @submit.prevent>
            <el-form-item :label="t('远端保存路径')">
              <div class="qr-remote-path-box">
                <el-tooltip
                  placement="top"
                  :content="remoteProjectPathLabel"
                  :disabled="!remotePathOverflowing"
                >
                  <span ref="remotePathRef" class="qr-remote-path-text">{{ remoteProjectPathLabel }}</span>
                </el-tooltip>
                <el-tag size="small" :type="remoteProjectError ? 'danger' : 'info'">
                  {{ remoteProjectStatusLabel }}
                </el-tag>
              </div>
              <p v-if="remoteProjectError" class="qr-field-error">{{ remoteProjectError }}</p>
            </el-form-item>
            <div class="qr-two-column">
              <el-form-item :label="t('机器人 SN')" required>
                <el-input
                  v-model="form.robotSerial"
                  :placeholder="t('请输入机器人 SN')"
                  :disabled="captureLocked || identityLoading"
                  @blur="handleRobotSerialBlur"
                />
                <p v-if="lastIdentityError" class="qr-field-error">{{ lastIdentityError }}</p>
              </el-form-item>
              <el-form-item :label="t('项目名称')" required>
                <el-input
                  v-model="form.projectName"
                  :placeholder="t('请输入项目名称')"
                  :disabled="captureLocked"
                  @blur="loadProjectData"
                />
              </el-form-item>
            </div>
            <div class="qr-two-column">
              <el-form-item :label="t('二维码类型')" required>
                <el-select v-model="form.markerType" :disabled="captureLocked">
                  <el-option
                    v-for="item in markerOptions"
                    :key="item.value"
                    :label="t(item.label)"
                    :value="item.value"
                  />
                </el-select>
              </el-form-item>
              <el-form-item :label="t('二维码尺寸（m）')" required>
                <el-input-number
                  v-model="form.markerSize"
                  :min="0.01"
                  :step="0.01"
                  :precision="3"
                  :disabled="captureLocked"
                />
              </el-form-item>
              <el-form-item :label="t('相机')" required>
                <el-select v-model="form.cameraId" :disabled="captureLocked" @change="handleCameraChange">
                  <el-option
                    v-for="item in cameraOptions"
                    :key="item.value"
                    :label="t(item.label)"
                    :value="item.value"
                  />
                </el-select>
              </el-form-item>
              <el-form-item :label="t('采集频率（帧/秒）')" required>
                <el-input-number
                  v-model="form.captureRate"
                  :min="1"
                  :max="10"
                  :step="1"
                  :disabled="captureLocked"
                />
              </el-form-item>
            </div>
            <div v-if="captureCompleted && !captureBusy" class="qr-post-capture-actions">
              <el-button class="qr-capture-button" size="small" plain @click="restartCapture">
                {{ t("重新采集") }}
              </el-button>
              <el-button class="qr-capture-button" size="small" type="primary" @click="openBuildDialog">
                {{ t("开始建图") }}
              </el-button>
            </div>
            <el-button
              v-else
              class="qr-capture-button"
              size="small"
              :type="capturing ? 'danger' : 'primary'"
              :loading="captureBusy"
              @click="toggleCapture"
            >
              {{ capturing ? t("结束采集") : t("开始采集") }}
            </el-button>
          </el-form>
        </section>

        <section class="qr-panel-section qr-capture-list-section">
          <div class="qr-section-title-row">
            <h2>{{ t("采集图片列表") }}</h2>
            <span>{{ capturedCountLabel }}</span>
          </div>
          <el-scrollbar class="qr-capture-list">
            <el-empty v-if="capturedFrames.length === 0" :image-size="88" :description="t('暂无图片')" />
            <div v-else class="qr-capture-items">
              <div v-for="frame in capturedFrames" :key="frame.id" class="qr-capture-item">
                <div class="qr-capture-thumb">
                  <img
                    v-if="frame.thumbnailDataUrl"
                    :src="frame.thumbnailDataUrl"
                    :alt="frame.fileName"
                  />
                  <el-icon v-else><VideoCamera /></el-icon>
                </div>
                <div class="qr-capture-meta">
                  <strong>{{ frame.fileName }}</strong>
                  <small>{{ frame.filePath }}</small>
                </div>
              </div>
            </div>
          </el-scrollbar>
        </section>
      </aside>

      <main class="qr-main-panel">
        <section class="qr-preview-panel">
          <div :class="['qr-connection-badge', { connected: isConnected }]">
            <el-icon><Link /></el-icon>
            <span>{{ connectionLabel }}</span>
          </div>
          <div v-if="cameraLive" class="qr-live-badge">
            <span>LIVE</span>
            <span>{{ liveFps }} FPS</span>
          </div>
          <div v-if="latestFrame" class="qr-frame-meta">
            <span>#{{ capturing ? latestFrame.frameIndex : previewFrameCount }}</span>
            <span>{{ latestFrame.timestampNs ?? "-" }}</span>
            <span v-if="latestFrame.duplicateTimestampCount">
              {{ t("重复") }} {{ latestFrame.duplicateTimestampCount }}
            </span>
            <span v-if="latestFrame.reopenedCameraCount">
              {{ t("重连") }} {{ latestFrame.reopenedCameraCount }}
            </span>
          </div>
          <img
            v-if="latestFrame"
            class="qr-camera-frame"
            :src="latestFrame.dataUrl"
            :alt="`${latestFrame.cameraId} camera frame`"
          />
          <div v-else class="qr-empty-preview">{{ t("暂无画面") }}</div>
        </section>

        <section class="qr-map-list-panel">
          <div class="qr-section-title-row">
            <h2>{{ t("建图列表") }}</h2>
            <span>{{ mapCountLabel }}</span>
            <el-button :icon="Refresh" text :loading="remoteProjectLoading" @click="loadProjectData">{{ t("刷新") }}</el-button>
          </div>
          <el-empty v-if="mapRecords.length === 0" :image-size="48" :description="t('暂无建图数据')" />
          <div v-else class="qr-map-items">
            <article v-for="record in mapRecords" :key="record.mapYmlPath" class="qr-map-item">
              <div class="qr-map-info">
                <strong>{{ record.mapName }}</strong>
                <span>
                  {{ t("成功") }} · {{ formatTime(record.updatedAt) }} · {{ t("码数") }} {{ record.quality?.nMarkers ?? "-" }}
                  · RMS {{ formatMetric(record.quality?.reprojRmsPxFinal) }}px
                </span>
                <small>{{ record.mapYmlPath }}</small>
              </div>
              <div class="qr-map-actions">
                <el-button size="small" :icon="View" text :disabled="!record.pcdPath" @click="previewMapPcd(record)">
                  {{ t("预览") }}
                </el-button>
                <el-button size="small" :icon="Delete" text type="danger" @click="deleteMap(record)">
                  {{ t("删除") }}
                </el-button>
              </div>
            </article>
          </div>
        </section>
      </main>
    </div>

    <el-dialog v-model="buildDialogVisible" :title="t('开始建图')" width="520px" :close-on-click-modal="!buildingMap">
      <el-form label-position="top" @submit.prevent>
        <el-form-item :label="t('建图名称')" required>
          <el-input
            v-model="buildForm.mapName"
            maxlength="30"
            show-word-limit
            :placeholder="t('请输入建图名称')"
            :disabled="buildingMap"
          />
        </el-form-item>
        <el-form-item :label="t('内参文件')">
          <div class="qr-remote-path-box">
            <span class="qr-remote-path-text">{{ t("使用 executor 项目目录中已保存的相机内参") }}</span>
            <el-tag size="small" type="info">{{ t("远端") }}</el-tag>
          </div>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button :disabled="buildingMap" @click="buildDialogVisible = false">{{ t("取消") }}</el-button>
        <el-button type="primary" :loading="buildingMap" @click="buildMap">{{ t("开始建图") }}</el-button>
      </template>
    </el-dialog>

    <el-dialog
      v-model="pcdPreviewVisible"
      class="qr-pcd-dialog"
      :title="t('预览点云')"
      width="min(960px, calc(100vw - 48px))"
      top="5vh"
    >
      <div class="qr-pcd-preview">
        <div class="qr-pcd-path-row">
          <el-input
            :model-value="pcdPreview?.filePath ?? ''"
            :placeholder="t('远端 PCD 文件路径')"
            readonly
          />
          <el-button
            :icon="Refresh"
            :loading="pcdPreviewLoading"
            :disabled="!pcdPreview"
            @click="reloadPcdPreview"
          >
            {{ t("重新加载") }}
          </el-button>
          <el-button :disabled="!pcdPreview" @click="resetPcdViewer">
            {{ t("重置视角") }}
          </el-button>
        </div>
        <div v-if="pcdPreview" class="qr-pcd-data-line">
          <span>{{ t("点数：{shown} / {total}", { shown: pcdPreview.points.length, total: pcdPreview.pointCount }) }}</span>
          <span>{{ t("数据格式：{format}", { format: pcdPreview.format }) }}</span>
          <span>{{ t("字段：{fields}{suffix}", { fields: pcdPreview.fields.join(', '), suffix: pcdPreview.truncated ? `, ${t('已抽样显示')}` : '' }) }}</span>
        </div>
        <div v-if="pcdPreviewLoading" class="qr-pcd-loading">{{ t("正在读取 PCD...") }}</div>
        <div v-else-if="pcdPreview" class="qr-pcd-stage">
          <div ref="pcdViewerContainerRef" class="qr-pcd-viewer" />
          <div class="qr-pcd-hint">{{ t("拖拽旋转 · 滚轮缩放 · 颜色表示 Z 高度") }}</div>
          <div v-if="pcdViewerError" class="qr-pcd-error">{{ pcdViewerError }}</div>
        </div>
        <el-empty v-else :image-size="64" :description="t('暂无预览数据')" />
      </div>
    </el-dialog>
  </section>
</template>

<style scoped>
.qr-mapping-page {
  display: flex;
  height: 100%;
  min-height: 0;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg-surface);
}

.qr-titlebar {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: clamp(52px, 7vh, 63px);
  padding: 0 16px;
  border-bottom: 1px solid var(--border);
  background: #ffffff;
}

.qr-titlebar h1 {
  margin: 0;
  color: var(--text-main);
  font-size: 18px;
  font-weight: 700;
  line-height: 1.25;
}

.qr-warning {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-height: 36px;
  padding: 7px 12px;
  border-bottom: 1px solid var(--border);
  background: #f7f9fc;
  color: #344054;
  font-size: 13px;
  line-height: 1.4;
}

.qr-warning-mark {
  display: inline-grid;
  width: 16px;
  height: 16px;
  place-items: center;
  border: 1px solid #f59e0b;
  border-radius: 50%;
  color: #f97316;
  font-size: 12px;
  font-weight: 700;
}

.qr-workspace {
  display: grid;
  flex: 1;
  min-height: 0;
  grid-template-columns: clamp(340px, 24vw, 460px) minmax(0, 1fr);
  overflow: hidden;
}

.qr-side-panel {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  overflow: hidden;
  border-right: 1px solid var(--border);
  background: #ffffff;
}

.qr-panel-section {
  flex: 0 0 auto;
  padding: clamp(8px, 1.3vh, 10px) 12px;
  border-bottom: 1px solid var(--border-subtle);
}

.qr-panel-section h2,
.qr-map-list-panel h2 {
  margin: 0 0 8px;
  font-size: 14px;
  line-height: 1.25;
}

.qr-inline-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
}

.qr-form :deep(.el-form-item) {
  flex: 1 1 auto;
  margin-bottom: 8px;
}

.qr-form :deep(.el-form-item__content) {
  min-width: 0;
  line-height: 1.2;
}

.qr-form :deep(.el-form-item__content > *) {
  flex: 1 1 auto;
  width: 100%;
}

.qr-form :deep(.el-select),
.qr-form :deep(.el-input-number) {
  width: 100%;
}

.qr-remote-path-box {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 28px;
  padding: 5px 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: #f8fafc;
  color: #475467;
  font-size: 12px;
  line-height: 1.4;
}

.qr-remote-path-box :deep(.el-tooltip) {
  display: flex;
  min-width: 0;
  flex: 1 1 auto;
}

.qr-remote-path-text {
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.qr-field-error {
  margin: 6px 0 0;
  color: #d92d20;
  font-size: 12px;
  line-height: 1.4;
}

.qr-two-column {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 8px;
}

.qr-two-column :deep(.el-input-number) {
  width: 100%;
}

.qr-capture-button {
  width: 100%;
  margin-left: 0px;
  min-height: 30px;
  white-space: normal;
}

.qr-post-capture-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.qr-post-capture-actions :deep(.el-button) {
  margin-left: 0;
  white-space: normal;
}

.qr-capture-list-section {
  display: flex;
  flex: 1 1 auto;
  min-height: 120px;
  flex-direction: column;
}

.qr-section-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  min-width: 0;
}

.qr-section-title-row h2 {
  flex: 1;
  min-width: 0;
}

.qr-section-title-row span {
  color: var(--text-subtle);
  font-size: 12px;
}

.qr-capture-list {
  flex: 1;
  min-height: 0;
}

.qr-capture-list :deep(.el-scrollbar__wrap) {
  overflow-x: hidden;
}

.qr-capture-items {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.qr-capture-item {
  display: grid;
  grid-template-columns: 80px minmax(0, 1fr);
  gap: 10px;
  padding: 8px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
}

.qr-capture-thumb {
  display: grid;
  width: 80px;
  height: 56px;
  place-items: center;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: #ffffff;
  color: var(--text-faint);
}

.qr-capture-thumb img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.qr-capture-meta {
  display: flex;
  min-width: 0;
  justify-content: center;
  flex-direction: column;
  gap: 6px;
}

.qr-capture-meta strong,
.qr-capture-meta small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.qr-capture-meta strong {
  font-size: 13px;
}

.qr-capture-meta small {
  color: var(--text-subtle);
  font-size: 12px;
}

.qr-main-panel {
  display: grid;
  min-width: 0;
  min-height: 0;
  grid-template-rows: minmax(220px, 1fr) clamp(210px, 26vh, 300px);
}

.qr-preview-panel {
  position: relative;
  display: grid;
  min-height: 0;
  place-items: center;
  overflow: hidden;
  border-bottom: 1px solid var(--border);
  background: #f5f7fb;
}

.qr-connection-badge {
  position: absolute;
  top: 12px;
  left: 12px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  padding: 0 10px;
  border-radius: var(--radius-sm);
  background: #c8ccd4;
  color: #ffffff;
  font-size: 13px;
}

.qr-connection-badge.connected {
  background: var(--brand);
}

.qr-live-badge {
  position: absolute;
  top: 12px;
  right: 12px;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 28px;
  padding: 0 10px;
  border: 1px solid #22c55e;
  border-radius: var(--radius-sm);
  background: #ecfdf3;
  color: #15803d;
  font-size: 12px;
  font-weight: 700;
}

.qr-frame-meta {
  position: absolute;
  right: 12px;
  bottom: 12px;
  display: inline-flex;
  max-width: min(72%, 720px);
  align-items: center;
  gap: 8px;
  overflow: hidden;
  padding: 5px 8px;
  border-radius: var(--radius-sm);
  background: rgb(15 23 42 / 0.72);
  color: #ffffff;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
}

.qr-frame-meta span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.qr-camera-frame {
  display: block;
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}

.qr-empty-preview {
  color: var(--text-faint);
  font-size: 20px;
}

.qr-map-list-panel {
  display: flex;
  min-height: 0;
  flex-direction: column;
  padding: clamp(10px, 1.6vh, 14px) 16px;
  background: #ffffff;
}

.qr-map-items {
  display: flex;
  min-height: 0;
  flex-direction: column;
  gap: 8px;
  overflow: auto;
}

.qr-map-item {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
}

.qr-map-info {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 4px;
}

.qr-map-info strong,
.qr-map-info span,
.qr-map-info small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.qr-map-info strong {
  font-size: 14px;
}

.qr-map-info span,
.qr-map-info small {
  color: var(--text-subtle);
  font-size: 12px;
}

.qr-map-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 2px;
}

.qr-map-actions :deep(.el-button) {
  margin-left: 0;
}

.qr-map-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}

:deep(.qr-pcd-dialog .el-dialog__body) {
  padding-top: 6px;
}

.qr-pcd-loading {
  display: grid;
  min-height: min(520px, calc(90vh - 220px));
  place-items: center;
  color: var(--text-subtle);
}

.qr-pcd-preview {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.qr-pcd-path-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 10px;
}

.qr-pcd-data-line {
  display: flex;
  align-items: center;
  gap: 16px;
  min-height: 24px;
  color: var(--text-subtle);
  font-size: 12px;
}

.qr-pcd-data-line span {
  flex: 0 1 auto;
}

.qr-pcd-stage {
  position: relative;
  min-height: min(520px, calc(90vh - 220px));
  overflow: hidden;
  background: #ffffff;
}

.qr-pcd-viewer {
  width: 100%;
  height: min(520px, calc(90vh - 220px));
}

.qr-pcd-viewer :deep(canvas),
.qr-pcd-webgl-canvas {
  display: block;
  width: 100%;
  height: 100%;
  cursor: grab;
}

.qr-pcd-viewer :deep(canvas:active),
.qr-pcd-webgl-canvas:active {
  cursor: grabbing;
}

.qr-pcd-hint {
  position: absolute;
  right: 10px;
  bottom: 10px;
  padding: 4px 8px;
  border-radius: var(--radius-sm);
  background: rgba(255, 255, 255, 0.88);
  color: var(--text-subtle);
  font-size: 12px;
  pointer-events: none;
}

.qr-pcd-error {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  background: rgba(255, 255, 255, 0.86);
  color: var(--danger);
  font-size: 13px;
}

@media (max-width: 1100px) {
  .qr-workspace {
    grid-template-columns: 340px minmax(0, 1fr);
  }
}

@media (max-width: 720px) {
  .qr-pcd-path-row {
    grid-template-columns: minmax(0, 1fr);
  }

  .qr-pcd-path-row :deep(.el-button) {
    width: 100%;
    margin-left: 0;
  }
}

@media (max-height: 760px) {
  .qr-titlebar {
    min-height: 50px;
  }

  .qr-warning {
    min-height: 32px;
    padding-top: 5px;
    padding-bottom: 5px;
  }

  .qr-capture-list-section {
    min-height: 96px;
  }

  .qr-main-panel {
    grid-template-rows: minmax(180px, 1fr) 190px;
  }

  .qr-capture-thumb {
    width: 68px;
    height: 48px;
  }

  .qr-capture-item {
    grid-template-columns: 68px minmax(0, 1fr);
  }
}
</style>
