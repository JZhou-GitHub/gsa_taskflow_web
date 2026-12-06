<script setup lang="ts">
import type {
  MqttStatus,
  PointRecordingPointRecord,
  PointRecordingStartCameraPreviewResult,
  PointRecordingStopCameraPreviewResult,
  QrMappingProjectMapRecord,
  QrMappingProjectSnapshot,
  RobotCameraCaptureFrame,
} from "@geniestudio/shared";
import {
  Delete,
  Link,
  Refresh,
  SwitchButton,
  UploadFilled,
  VideoCamera,
  WarningFilled,
} from "@element-plus/icons-vue";
import { ElMessage, ElMessageBox } from "element-plus";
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
const SAVE_TARGET_TIMEOUT_MS = 90_000;
const SAVE_INITIAL_PHOTO_TIMEOUT_MS = 210_000;
const DELETE_POINT_TIMEOUT_MS = 45_000;
const SUBMIT_RECORDING_TIMEOUT_MS = 210_000;
const GDK_CAMERA_TIMEOUT_MS = 3_000;
const ROBOT_IDENTITY_TIMEOUT_MS = 3_000;
const POINT_RECORDING_TIMEOUT_MS = 60_000;
const PREVIEW_CAPTURE_RATE_FPS = 10;
const PREVIEW_STALL_TIMEOUT_MS = 8_000;
const ROBOT_SERIAL_STORAGE_KEY = "gsa_qr_mapping_robot_serial";

const form = reactive({
  executorAddress: "",
  robotSerial: "",
  projectName: "",
  arm: "left_arm" as "left_arm" | "right_arm",
  cameraId: "hand_left_color",
});

const mqttStatus = ref<MqttStatus | null>(null);
const connecting = ref(false);
const disconnecting = ref(false);
const identityLoading = ref(false);
const lastIdentityError = ref("");
const previewStarting = ref(false);
const previewStopping = ref(false);
const previewSession = ref<PointRecordingStartCameraPreviewResult | null>(null);
const savingTargetPoint = ref(false);
const savingInitialPhotoPoint = ref(false);
const deletingTargetPointNames = ref<Set<string>>(new Set());
const deletingInitialPhotoPointNames = ref<Set<string>>(new Set());
const submittingRecording = ref(false);
const latestFrame = ref<RobotCameraCaptureFrame | null>(null);
const previewFrameCount = ref(0);
const lastPreviewError = ref("");
const previewStalled = ref(false);
const previewPausedMessage = ref("");
const remoteProjectSnapshot = ref<QrMappingProjectSnapshot | null>(null);
const remoteProjectLoading = ref(false);
const remoteProjectError = ref("");
const targetPoints = ref<PointRecordingPointRecord[]>([]);
const initialPhotoPoints = ref<PointRecordingPointRecord[]>([]);
let unsubscribePreviewFrames: (() => void) | null = null;
let pageDisposed = false;
let previewStallTimer: number | null = null;
const { locale, t } = useI18n();

const isConnected = computed(() => mqttStatus.value?.state === "connected");
const connectionLabel = computed(() => (isConnected.value ? t("已连接") : t("未连接")));
const previewing = computed(() => previewSession.value !== null);
const previewBusy = computed(() => previewStarting.value || previewStopping.value);
const previewPausedForSave = computed(() => Boolean(previewPausedMessage.value));
const pointMutationBusy = computed(
  () =>
    savingTargetPoint.value
    || savingInitialPhotoPoint.value
    || deletingTargetPointNames.value.size > 0
    || deletingInitialPhotoPointNames.value.size > 0,
);
const targetEmptyText = computed(() =>
  targetPoints.value.length === 0 ? t("暂无目标点位") : "",
);
const initialPhotoEmptyText = computed(() =>
  initialPhotoPoints.value.length === 0 ? t("暂无初始拍照点位") : "",
);
const activeMapRecord = computed<QrMappingProjectMapRecord | null>(() => {
  const snapshot = remoteProjectSnapshot.value;
  if (!snapshot) {
    return null;
  }
  return snapshot.maps.find((item) => item.active)
    ?? snapshot.maps.find((item) => item.mapName === snapshot.activeMapName)
    ?? snapshot.maps[0]
    ?? null;
});
const remoteProjectPathLabel = computed(
  () => remoteProjectSnapshot.value?.projectRoot || t("连接 executor 后按项目名称自动获取"),
);
const activeMapPathLabel = computed(
  () => activeMapRecord.value?.mapYmlPath || t("项目成功建图后自动显示"),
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
const activeMapPathRef = ref<HTMLElement | null>(null);
const remotePathOverflowing = ref(false);
const activeMapPathOverflowing = ref(false);

function isTextOverflowing(el: HTMLElement | null | undefined): boolean {
  return Boolean(el) && el!.scrollWidth > el!.clientWidth;
}

function checkPathOverflow(): void {
  remotePathOverflowing.value = isTextOverflowing(remotePathRef.value);
  activeMapPathOverflowing.value = isTextOverflowing(activeMapPathRef.value);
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

const armOptions = [
  { label: "左臂", value: "left_arm" },
  { label: "右臂", value: "right_arm" },
];

const cameraOptions = [
  { label: "左手彩色相机", value: "hand_left_color" },
  { label: "右手彩色相机", value: "hand_right_color" },
];

function storeRobotSerial(value: string): void {
  try {
    window.localStorage.setItem(ROBOT_SERIAL_STORAGE_KEY, value.trim());
  } catch {
    return;
  }
}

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
        await loadRemoteProjectSnapshot();
        await startPreviewIfReady({ silent: true });
      })();
    } else {
      form.robotSerial = "";
      remoteProjectSnapshot.value = null;
      remoteProjectError.value = "";
      targetPoints.value = [];
      initialPhotoPoints.value = [];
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
    const result = await ipcTimeout(
      t("连接 Executor"),
      mqttApi.connect({
        mode: "mqtt",
        brokerUrl,
        clientId: "ansrobex-studio-point-recording",
      }),
      10_000,
      t("请确认 MQTT broker 可访问"),
    );
    if (!result.ok) {
      ElMessage.error(getResultErrorMessage(result));
      return;
    }
    mqttStatus.value = result.data;
    form.executorAddress = brokerUrl;
    storeExecutorBrokerUrl(brokerUrl);
    ElMessage.success(t("Executor 已连接"));
    await refreshRobotIdentity({ silent: false });
    await loadRemoteProjectSnapshot();
    await startPreviewIfReady();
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
    if (previewSession.value && !(await stopPreview({ silent: true }))) {
      previewSession.value = null;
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
    targetPoints.value = [];
    initialPhotoPoints.value = [];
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

const handleProjectBlur = async () => {
  storeRobotSerial(form.robotSerial);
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
      imageLimit: 10,
    });
    if (!result.ok) {
      remoteProjectError.value = getResultErrorMessage(result);
      return false;
    }
    remoteProjectSnapshot.value = result.data;
    targetPoints.value = normalizeRemotePoints(result.data.targetPoints, "target");
    initialPhotoPoints.value = normalizeRemotePoints(
      result.data.initialPhotoPoints,
      "initial_photo",
    );
    return true;
  } catch (error) {
    remoteProjectError.value = getErrorMessage(error, t("二维码建图项目快照读取失败"));
    return false;
  } finally {
    remoteProjectLoading.value = false;
  }
};

const handleCameraChange = async () => {
  latestFrame.value = null;
  previewFrameCount.value = 0;
  if (previewSession.value) {
    await stopPreview({ silent: true });
  }
  await startPreviewIfReady({ silent: true });
};

const handleArmChange = async () => {
  form.cameraId = form.arm === "right_arm" ? "hand_right_color" : "hand_left_color";
  await handleCameraChange();
};

const clearPreviewStallTimer = () => {
  if (previewStallTimer !== null) {
    window.clearTimeout(previewStallTimer);
    previewStallTimer = null;
  }
  previewStalled.value = false;
};

/** 预览期间每收到一帧就重置看门狗；超过阈值没有新帧时提示用户相机已停更。 */
const armPreviewStallTimer = () => {
  if (previewStallTimer !== null) {
    window.clearTimeout(previewStallTimer);
  }
  previewStalled.value = false;
  previewStallTimer = window.setTimeout(() => {
    previewStalled.value = true;
    previewStallTimer = null;
  }, PREVIEW_STALL_TIMEOUT_MS);
};

const readPreviewLastError = (
  value: PointRecordingStopCameraPreviewResult["lastError"],
): string => {
  if (!value || typeof value !== "object") {
    return "";
  }
  const message = (value as { message?: unknown }).message;
  return typeof message === "string" ? message.trim() : "";
};

const isCameraImageError = (message: string): boolean =>
  /latest image|get_latest_image|camera|相机/i.test(message);

const restartPreview = async () => {
  if (previewBusy.value) {
    return;
  }
  if (previewSession.value) {
    const stopped = await stopPreview({ silent: true });
    if (!stopped) {
      ElMessage.warning(t("停止当前预览失败，请稍后再试"));
      return;
    }
  }
  latestFrame.value = null;
  previewFrameCount.value = 0;
  lastPreviewError.value = "";
  clearPreviewStallTimer();
  await startPreviewIfReady();
};

const startPreviewIfReady = async (options: { silent?: boolean } = {}): Promise<boolean> => {
  if (!isConnected.value || previewSession.value || previewBusy.value) {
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
      t("点位录制相机预览启动"),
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
    armPreviewStallTimer();
    return true;
  } catch (error) {
    if (!options.silent) {
      ElMessage.error(getErrorMessage(error, t("点位录制相机预览启动失败")));
    }
    return false;
  } finally {
    previewStarting.value = false;
  }
};

const stopPreview = async (options: { silent?: boolean } = {}): Promise<boolean> => {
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
      t("点位录制相机预览停止"),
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
    clearPreviewStallTimer();
    const cameraError = readPreviewLastError(result.data.lastError);
    if (cameraError && (result.data.framesPublished ?? 0) === 0) {
      lastPreviewError.value = cameraError;
      if (!options.silent) {
        ElMessage.warning(t("相机预览未取到画面：{error}", { error: cameraError }));
      }
    }
    previewSession.value = null;
    return true;
  } catch (error) {
    if (!options.silent) {
      ElMessage.error(getErrorMessage(error, t("点位录制相机预览停止失败")));
    }
    return false;
  } finally {
    previewStopping.value = false;
  }
};

const saveTargetPoint = async () => {
  if (!validateRecordingBase()) {
    return;
  }

  const pointName = await promptPointName(t("保存目标点位"), nextTargetPointName());
  if (!pointName) {
    return;
  }
  if (!(await confirmOverwritePoint("target", pointName))) {
    return;
  }

  savingTargetPoint.value = true;
  try {
    const result = await runWithPreviewPaused(
      () => saveTargetPointRemote(pointName),
      t("目标点位保存中，实时预览已暂停"),
    );
    if (!result.ok) {
      ElMessage.error(getResultErrorMessage(result));
      return;
    }
    targetPoints.value = upsertPointRecord(targetPoints.value, result.data);
    ElMessage.success(t("目标点位已保存到 executor"));
    await loadRemoteProjectSnapshot();
  } catch (error) {
    ElMessage.error(getErrorMessage(error, t("目标点位保存失败")));
  } finally {
    savingTargetPoint.value = false;
  }
};

const saveInitialPhotoPoint = async () => {
  if (!validateRecordingBase()) {
    return;
  }

  const pointName = await promptPointName(t("保存初始拍照点位"), nextInitialPhotoPointName());
  if (!pointName) {
    return;
  }
  if (!(await confirmOverwritePoint("initial_photo", pointName))) {
    return;
  }

  savingInitialPhotoPoint.value = true;
  try {
    const result = await runWithPreviewPaused(
      () => saveInitialPhotoPointRemote(pointName),
      t("初始拍照点位保存中，实时预览已暂停"),
    );
    if (!result.ok) {
      const message = getResultErrorMessage(result);
      ElMessage.error(message);
      if (isCameraImageError(message)) {
        previewStalled.value = true;
        ElMessage.warning(t("executor 相机未取到图像，请重启 executor 相机服务后点击“重启预览”再试"));
      }
      return;
    }
    initialPhotoPoints.value = upsertPointRecord(initialPhotoPoints.value, result.data);
    ElMessage.success(t("初始拍照点位草稿已保存"));
    await loadRemoteProjectSnapshot();
  } catch (error) {
    const message = getErrorMessage(error, t("初始拍照点位保存失败"));
    ElMessage.error(message);
    if (isCameraImageError(message)) {
      previewStalled.value = true;
      ElMessage.warning(t("executor 相机未取到图像，请重启 executor 相机服务后点击“重启预览”再试"));
    }
  } finally {
    savingInitialPhotoPoint.value = false;
  }
};

const submitRecording = async () => {
  if (!validateRecordingBase()) {
    return;
  }
  if (targetPoints.value.length === 0) {
    ElMessage.warning(t("请先保存目标点位"));
    return;
  }
  if (initialPhotoPoints.value.length === 0) {
    ElMessage.warning(t("请先保存初始拍照点位"));
    return;
  }

  const pointRecordingApi = ensureApi(window.pointRecordingApi, "pointRecordingApi");
  if (!pointRecordingApi) {
    return;
  }
  submittingRecording.value = true;
  try {
    const result = await ipcTimeout(
      t("点位录制提交"),
      pointRecordingApi.submitRecording({
        robotSerial: form.robotSerial,
        projectName: form.projectName,
      }),
      SUBMIT_RECORDING_TIMEOUT_MS,
      t("请确认 executor 在线"),
    );
    if (!result.ok) {
      ElMessage.error(getResultErrorMessage(result));
      return;
    }
    ElMessage.success(
      t("点位录制已提交：目标 {targetCount} 个，初始拍照 {photoCount} 个", {
        targetCount: result.data.targetPointCount,
        photoCount: result.data.initialPhotoPointCount,
      }),
    );
    await loadRemoteProjectSnapshot();
  } catch (error) {
    ElMessage.error(getErrorMessage(error, t("点位录制提交失败")));
  } finally {
    submittingRecording.value = false;
  }
};

const deleteTargetPoint = async (point: PointRecordingPointRecord) => {
  if (!validateRecordingIdentity()) {
    return;
  }
  if (!(await confirmDeletePoint("target", point.pointName))) {
    return;
  }

  setDeletingPoint(deletingTargetPointNames, point.pointName, true);
  try {
    const result = await deletePointRemote("target", point.pointName);
    if (!result.ok) {
      ElMessage.error(getResultErrorMessage(result));
      return;
    }
    targetPoints.value = targetPoints.value.filter((item) => item.pointName !== point.pointName);
    ElMessage.success(t("目标点位已删除"));
    await loadRemoteProjectSnapshot();
  } catch (error) {
    ElMessage.error(getErrorMessage(error, t("目标点位删除失败")));
  } finally {
    setDeletingPoint(deletingTargetPointNames, point.pointName, false);
  }
};

const deleteInitialPhotoPoint = async (point: PointRecordingPointRecord) => {
  if (!validateRecordingIdentity()) {
    return;
  }
  if (!(await confirmDeletePoint("initial_photo", point.pointName))) {
    return;
  }

  setDeletingPoint(deletingInitialPhotoPointNames, point.pointName, true);
  try {
    const result = await deletePointRemote("initial_photo", point.pointName);
    if (!result.ok) {
      ElMessage.error(getResultErrorMessage(result));
      return;
    }
    initialPhotoPoints.value = initialPhotoPoints.value.filter(
      (item) => item.pointName !== point.pointName,
    );
    ElMessage.success(t("初始拍照点位已删除"));
    await loadRemoteProjectSnapshot();
  } catch (error) {
    ElMessage.error(getErrorMessage(error, t("初始拍照点位删除失败")));
  } finally {
    setDeletingPoint(deletingInitialPhotoPointNames, point.pointName, false);
  }
};

const validateRecordingBase = (): boolean => {
  if (!validateRecordingIdentity()) {
    return false;
  }
  if (!activeMapRecord.value?.mapName) {
    ElMessage.warning(t("当前项目还没有可用地图，请先完成二维码建图"));
    return false;
  }
  return true;
};

const validateRecordingIdentity = (): boolean => {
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
  return true;
};

const saveTargetPointRemote = async (pointName: string) => {
  const pointRecordingApi = ensureApi(window.pointRecordingApi, "pointRecordingApi");
  if (!pointRecordingApi) {
    throw new Error(t("未检测到 pointRecordingApi"));
  }
  return ipcTimeout(
    t("目标点位保存"),
    pointRecordingApi.saveTargetPoint({
      robotSerial: form.robotSerial,
      projectName: form.projectName,
      pointName,
      arm: form.arm,
      cameraId: form.cameraId,
      mapName: activeMapRecord.value?.mapName,
      timeoutMs: POINT_RECORDING_TIMEOUT_MS,
    }),
    SAVE_TARGET_TIMEOUT_MS,
    t("请确认 executor 在线且机器人状态可读取"),
  );
};

const saveInitialPhotoPointRemote = async (pointName: string) => {
  const pointRecordingApi = ensureApi(window.pointRecordingApi, "pointRecordingApi");
  if (!pointRecordingApi) {
    throw new Error(t("未检测到 pointRecordingApi"));
  }
  return ipcTimeout(
    t("初始拍照点位保存"),
      pointRecordingApi.saveInitialPhotoPoint({
      robotSerial: form.robotSerial,
      projectName: form.projectName,
      pointName,
      arm: form.arm,
      cameraId: form.cameraId,
      mapName: activeMapRecord.value?.mapName,
      timeoutMs: POINT_RECORDING_TIMEOUT_MS,
    }),
    SAVE_INITIAL_PHOTO_TIMEOUT_MS,
    t("请确认 executor 在线且相机可用"),
  );
};

const deletePointRemote = async (
  kind: PointRecordingPointRecord["pointKind"],
  pointName: string,
) => {
  const pointRecordingApi = ensureApi(window.pointRecordingApi, "pointRecordingApi");
  if (!pointRecordingApi) {
    throw new Error(t("未检测到 pointRecordingApi"));
  }
  const input = {
    robotSerial: form.robotSerial,
    projectName: form.projectName,
    pointName,
  };
  const promise = kind === "target"
    ? pointRecordingApi.deleteTargetPoint(input)
    : pointRecordingApi.deleteInitialPhotoPoint(input);
  return ipcTimeout(
    kind === "target" ? t("目标点位删除") : t("初始拍照点位删除"),
    promise,
    DELETE_POINT_TIMEOUT_MS,
    t("请确认 executor 在线"),
  );
};

const runWithPreviewPaused = async <T,>(
  operation: () => Promise<T>,
  pausedMessage: string,
): Promise<T> => {
  const shouldRestartPreview = Boolean(previewSession.value);
  let previewStopped = false;
  if (shouldRestartPreview) {
    previewPausedMessage.value = pausedMessage;
    previewStopped = await stopPreview({ silent: true });
  }
  try {
    return await operation();
  } finally {
    if (shouldRestartPreview && previewStopped && !pageDisposed) {
      const restarted = await startPreviewIfReady({ silent: true });
      if (!restarted) {
        markPreviewRestoreFailed();
      }
    }
    previewPausedMessage.value = "";
  }
};

const markPreviewRestoreFailed = () => {
  clearPreviewStallTimer();
  latestFrame.value = null;
  previewFrameCount.value = 0;
  previewSession.value = null;
  lastPreviewError.value = t("预览未恢复，请重新连接/重启预览");
  ElMessage.warning(lastPreviewError.value);
};

const promptPointName = async (title: string, defaultValue: string): Promise<string | null> => {
  try {
    const result = await ElMessageBox.prompt(t("请输入点位名称"), title, {
      confirmButtonText: t("保存"),
      cancelButtonText: t("取消"),
      inputValue: defaultValue,
      inputPattern: /^[A-Za-z0-9_\-\u4e00-\u9fff]{1,64}$/,
      inputErrorMessage: t("点位名称只能包含中文、英文、数字、下划线和中划线，长度 1~64"),
    });
    return result.value.trim();
  } catch {
    return null;
  }
};

const confirmOverwritePoint = async (
  kind: PointRecordingPointRecord["pointKind"],
  pointName: string,
): Promise<boolean> => {
  const records = kind === "target" ? targetPoints.value : initialPhotoPoints.value;
  if (!records.some((item) => item.pointName === pointName)) {
    return true;
  }
  try {
    await ElMessageBox.confirm(
      kind === "target"
        ? t("同名目标点位已存在，保存后会覆盖旧点位，项目需重新提交录制后才能用于应用。是否继续？")
        : t("同名初始拍照点位已存在，保存后会覆盖旧草稿，项目需重新提交录制后才能用于应用。是否继续？"),
      t("覆盖确认"),
      {
        confirmButtonText: t("继续保存"),
        cancelButtonText: t("取消"),
        type: "warning",
      },
    );
    return true;
  } catch {
    return false;
  }
};

const confirmDeletePoint = async (
  kind: PointRecordingPointRecord["pointKind"],
  pointName: string,
): Promise<boolean> => {
  try {
    await ElMessageBox.confirm(
      kind === "target"
        ? t("确认删除目标点位“{name}”？项目需重新提交录制后才能用于应用。", { name: pointName })
        : t("确认删除初始拍照点位“{name}”？对应目录会从 executor 删除。", { name: pointName }),
      t("删除确认"),
      {
        confirmButtonText: t("删除"),
        cancelButtonText: t("取消"),
        type: "warning",
        confirmButtonClass: "el-button--danger",
      },
    );
    return true;
  } catch {
    return false;
  }
};

const nextTargetPointName = (): string => nextAvailablePointName("grasp_", targetPoints.value, 1);

const nextInitialPhotoPointName = (): string =>
  nextAvailablePointName("photo_", initialPhotoPoints.value, 3);

const nextAvailablePointName = (
  prefix: string,
  records: PointRecordingPointRecord[],
  padLength: number,
): string => {
  const used = new Set(records.map((item) => item.pointName));
  let index = 1;
  while (true) {
    const name = `${prefix}${String(index).padStart(padLength, "0")}`;
    if (!used.has(name)) {
      return name;
    }
    index += 1;
  }
};

const upsertPointRecord = (
  records: PointRecordingPointRecord[],
  record: PointRecordingPointRecord,
): PointRecordingPointRecord[] => [
  record,
  ...records.filter((item) => item.pointName !== record.pointName),
];

const setDeletingPoint = (
  pointNamesRef: typeof deletingTargetPointNames,
  pointName: string,
  deleting: boolean,
): void => {
  const next = new Set(pointNamesRef.value);
  if (deleting) {
    next.add(pointName);
  } else {
    next.delete(pointName);
  }
  pointNamesRef.value = next;
};

const isDeletingTargetPoint = (pointName: string): boolean =>
  deletingTargetPointNames.value.has(pointName);

const isDeletingInitialPhotoPoint = (pointName: string): boolean =>
  deletingInitialPhotoPointNames.value.has(pointName);

const normalizeRemotePoints = (
  records: PointRecordingPointRecord[] | undefined,
  kind: PointRecordingPointRecord["pointKind"],
): PointRecordingPointRecord[] =>
  (records ?? [])
    .filter((item) => item.pointKind === kind && Boolean(item.pointName))
    .map((item) => ({
      ...item,
      savedAt: item.savedAt || new Date().toISOString(),
    }));

const handlePreviewFrame = (event: {
  sessionId: string;
  frame: RobotCameraCaptureFrame;
  frameCount: number;
  error?: string;
}) => {
  if (!previewSession.value || event.sessionId !== previewSession.value.sessionId) {
    return;
  }
  if (event.frame.dataUrl) {
    latestFrame.value = event.frame;
    armPreviewStallTimer();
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

const formatTime = (value: string | undefined): string => {
  if (!value) {
    return "--:--:--";
  }
  return new Intl.DateTimeFormat(locale.value, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date(value));
};

onMounted(() => {
  pageDisposed = false;
  void refreshConnectionStatus();
  const pointRecordingApi = ensureApi(window.pointRecordingApi, "pointRecordingApi", false);
  unsubscribePreviewFrames = pointRecordingApi?.onCameraPreviewFrame(handlePreviewFrame) ?? null;
  void nextTick(checkPathOverflow);
  window.addEventListener("resize", checkPathOverflow);
});

onBeforeUnmount(() => {
  pageDisposed = true;
  clearPreviewStallTimer();
  unsubscribePreviewFrames?.();
  unsubscribePreviewFrames = null;
  window.removeEventListener("resize", checkPathOverflow);
  void stopPreview({ silent: true });
});

watch(
  () => [remoteProjectPathLabel.value, activeMapPathLabel.value],
  () => {
    void nextTick(checkPathOverflow);
  },
);
</script>

<template>
  <section class="point-recording-page">
    <header class="point-titlebar">
      <h1>{{ t("点位录制") }}</h1>
      <LanguageToggle />
    </header>

    <div class="point-workspace">
      <aside class="point-side-panel">
        <div class="point-side-scroll">
          <section class="point-panel-section">
            <h2>{{ t("连接 Executor") }}</h2>
            <div class="point-inline-row">
              <el-input
                v-model="form.executorAddress"
                size="small"
                :placeholder="t('请输入 Executor 地址，例如 192.168.1.20:1883')"
                clearable
              />
              <el-button
                v-if="!isConnected"
                type="primary"
                size="small"
                :icon="Link"
                :loading="connecting"
                @click="connectExecutor"
              >
                {{ t("连接") }}
              </el-button>
              <el-button
                v-else
                size="small"
                :icon="SwitchButton"
                :loading="disconnecting"
                @click="disconnectExecutor"
              >
                {{ t("断开") }}
              </el-button>
            </div>
          </section>

          <section class="point-panel-section">
            <h2>{{ t("录制设置") }}</h2>
            <el-form label-position="top" size="small" class="point-form" @submit.prevent>
              <div class="point-two-column">
                <el-form-item :label="t('机器人 SN')" required>
                  <el-input
                    v-model="form.robotSerial"
                    :placeholder="t('请输入机器人 SN')"
                    :disabled="identityLoading"
                    @blur="handleProjectBlur"
                  />
                  <p v-if="lastIdentityError" class="point-field-error">{{ lastIdentityError }}</p>
                </el-form-item>
                <el-form-item :label="t('项目名称')" required>
                  <el-input
                    v-model="form.projectName"
                    :placeholder="t('请输入二维码建图项目名称')"
                    @blur="handleProjectBlur"
                  />
                </el-form-item>
              </div>
              <el-form-item :label="t('远端建图路径')">
                <div class="point-remote-path-box">
                  <el-tooltip
                    placement="top"
                    :content="remoteProjectPathLabel"
                    :disabled="!remotePathOverflowing"
                  >
                    <span ref="remotePathRef" class="point-remote-path-text">{{ remoteProjectPathLabel }}</span>
                  </el-tooltip>
                  <el-tag size="small" :type="remoteProjectError ? 'danger' : 'info'">
                    {{ remoteProjectStatusLabel }}
                  </el-tag>
                </div>
                <p v-if="remoteProjectError" class="point-field-error">{{ remoteProjectError }}</p>
              </el-form-item>
              <el-form-item :label="t('当前地图文件')">
                <div class="point-remote-path-box">
                  <el-tooltip
                    placement="top"
                    :content="activeMapPathLabel"
                    :disabled="!activeMapPathOverflowing"
                  >
                    <span ref="activeMapPathRef" class="point-remote-path-text">{{ activeMapPathLabel }}</span>
                  </el-tooltip>
                  <el-button text size="small" :loading="remoteProjectLoading" @click="loadRemoteProjectSnapshot">
                    {{ t("刷新") }}
                  </el-button>
                </div>
              </el-form-item>
              <div class="point-two-column">
                <el-form-item :label="t('执行手臂')" required>
                  <el-select v-model="form.arm" :disabled="previewBusy" @change="handleArmChange">
                    <el-option
                      v-for="item in armOptions"
                      :key="item.value"
                      :label="t(item.label)"
                      :value="item.value"
                    />
                  </el-select>
                </el-form-item>
                <el-form-item :label="t('摄像头')">
                  <el-select v-model="form.cameraId" :disabled="previewBusy" @change="handleCameraChange">
                    <el-option
                      v-for="item in cameraOptions"
                      :key="item.value"
                      :label="t(item.label)"
                      :value="item.value"
                    />
                  </el-select>
                </el-form-item>
              </div>
            </el-form>
          </section>

          <section class="point-panel-section point-record-section">
            <div class="point-section-title-row">
              <h2>{{ t("目标点位录制") }}</h2>
            </div>
            <div class="point-list point-list--target">
              <div v-if="targetPoints.length === 0" class="point-list-empty">{{ targetEmptyText }}</div>
              <div v-else class="point-items">
                <div v-for="point in targetPoints" :key="point.pointName" class="point-item">
                  <div class="point-item-main">
                    <strong>{{ point.pointName }}</strong>
                    <span>{{ formatTime(point.savedAt) }} · {{ point.cameraId || form.cameraId }}</span>
                  </div>
                  <div class="point-item-actions">
                    <el-tag
                      class="point-record-state-tag"
                      size="small"
                      :type="point.localizationReady ? 'success' : 'warning'"
                    >
                      {{ point.localizationReady ? t("已提交") : t("草稿") }}
                    </el-tag>
                    <el-tooltip :content="t('删除目标点位')" placement="top">
                      <el-button
                        class="point-delete-button"
                        text
                        type="danger"
                        :icon="Delete"
                        :loading="isDeletingTargetPoint(point.pointName)"
                        :disabled="savingTargetPoint || savingInitialPhotoPoint || submittingRecording"
                        @click="deleteTargetPoint(point)"
                      />
                    </el-tooltip>
                  </div>
                </div>
              </div>
            </div>
            <el-button
              class="point-action-button"
              type="primary"
              plain
              size="small"
              :loading="savingTargetPoint"
              :disabled="savingInitialPhotoPoint || submittingRecording || deletingTargetPointNames.size > 0"
              @click="saveTargetPoint"
            >
              {{ t("保存目标点位") }}
            </el-button>
          </section>

          <section class="point-panel-section point-record-section">
            <div class="point-section-title-row">
              <h2>{{ t("初始拍照点位") }}</h2>
            </div>
            <div class="point-list">
              <div v-if="initialPhotoPoints.length === 0" class="point-list-empty">
                {{ initialPhotoEmptyText }}
              </div>
              <div v-else class="point-items">
                <div v-for="point in initialPhotoPoints" :key="point.pointName" class="point-item">
                  <div class="point-item-main">
                    <strong>{{ point.pointName }}</strong>
                    <span>{{ formatTime(point.savedAt) }} · {{ point.cameraId || form.cameraId }}</span>
                  </div>
                  <div class="point-item-actions">
                    <el-tooltip :content="t('删除初始拍照点位')" placement="top">
                      <el-button
                        class="point-delete-button"
                        text
                        type="danger"
                        :icon="Delete"
                        :loading="isDeletingInitialPhotoPoint(point.pointName)"
                        :disabled="savingTargetPoint || savingInitialPhotoPoint || submittingRecording"
                        @click="deleteInitialPhotoPoint(point)"
                      />
                    </el-tooltip>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>

        <div class="point-footer-actions">
          <el-button
            type="primary"
            plain
            size="small"
            :loading="savingInitialPhotoPoint"
            :disabled="savingTargetPoint || submittingRecording || remoteProjectLoading || deletingInitialPhotoPointNames.size > 0"
            @click="saveInitialPhotoPoint"
          >
            {{ t("保存初始拍照点位") }}
          </el-button>
          <el-button
            type="primary"
            size="small"
            :loading="submittingRecording"
            :disabled="pointMutationBusy"
            @click="submitRecording"
          >
            {{ t("提交录制") }}
          </el-button>
        </div>
      </aside>

      <main class="point-preview-panel">
        <div :class="['point-connection-badge', { connected: isConnected }]">
          <el-icon><Link /></el-icon>
          <span>{{ connectionLabel }}</span>
        </div>
        <div v-if="previewing" class="point-live-badge">
          <span>LIVE</span>
          <span>{{ previewFrameCount }}</span>
        </div>
        <el-button
          v-if="isConnected"
          class="point-preview-restart"
          size="small"
          :icon="Refresh"
          :loading="previewBusy"
          @click="restartPreview"
        >
          {{ t("重启预览") }}
        </el-button>
        <div v-if="lastPreviewError || previewStalled" class="point-preview-alert">
          <el-icon><WarningFilled /></el-icon>
          <span>
            {{
              lastPreviewError
                || t("相机已超过 {seconds} 秒没有新画面，请检查 executor 相机状态或重启预览", {
                  seconds: PREVIEW_STALL_TIMEOUT_MS / 1000,
                })
            }}
          </span>
        </div>
        <img
          v-if="latestFrame"
          class="point-camera-frame"
          :src="latestFrame.dataUrl"
          :alt="`${latestFrame.cameraId} camera frame`"
        />
        <div v-else class="point-empty-preview">
          <el-icon><VideoCamera /></el-icon>
          <span>{{ t("暂无画面") }}</span>
        </div>
        <div v-if="previewPausedForSave" class="point-preview-pause-overlay">
          <el-icon><VideoCamera /></el-icon>
          <strong>{{ t("保存中") }}</strong>
          <span>{{ previewPausedMessage }}</span>
        </div>
      </main>
    </div>
  </section>
</template>

<style scoped>
.point-recording-page {
  display: flex;
  height: 100%;
  min-height: 0;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg-surface);
}

.point-titlebar {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: clamp(52px, 7vh, 63px);
  padding: 0 16px 0 clamp(16px, 2vw, 24px);
  border-bottom: 1px solid var(--border);
  background: #ffffff;
}

.point-titlebar h1 {
  margin: 0;
  color: var(--text-main);
  font-size: 18px;
  font-weight: 700;
  line-height: 1.25;
}

.point-titlebar span {
  color: var(--text-subtle);
  font-size: 13px;
}

.point-workspace {
  display: grid;
  flex: 1;
  min-height: 0;
  grid-template-columns: clamp(340px, 24vw, 460px) minmax(0, 1fr);
  overflow: hidden;
}

.point-side-panel {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  overflow: hidden;
  border-right: 1px solid var(--border);
  background: #ffffff;
}

.point-side-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding-bottom: 8px;
  scrollbar-gutter: stable;
}

.point-panel-section {
  padding: clamp(8px, 1.3vh, 10px) 12px;
  border-bottom: 1px solid var(--border-subtle);
}

.point-panel-section.point-record-section {
  overflow: visible;
}

.point-panel-section h2 {
  margin: 0 0 8px;
  color: var(--text-main);
  font-size: 14px;
  line-height: 1.25;
}

.point-inline-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
}

.point-form :deep(.el-form-item) {
  flex: 1 1 auto;
  margin-bottom: 8px;
}

.point-form :deep(.el-form-item__content) {
  min-width: 0;
  line-height: 1.2;
}

.point-form :deep(.el-form-item__content > *) {
  flex: 1 1 auto;
  width: 100%;
}

.point-form :deep(.el-select),
.point-form :deep(.el-input-number) {
  width: 100%;
}

.point-remote-path-box {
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

.point-remote-path-box :deep(.el-tooltip) {
  display: flex;
  min-width: 0;
  flex: 1 1 auto;
}

.point-remote-path-text {
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.point-field-error {
  margin: 6px 0 0;
  color: #d92d20;
  font-size: 12px;
  line-height: 1.4;
}

.point-field-hint {
  margin: 8px 0 0;
  color: #667085;
  font-size: 12px;
  line-height: 1.4;
}

.point-field-hint.is-warning {
  color: #b54708;
}

.point-two-column {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 8px;
}

.point-two-column :deep(.el-input-number) {
  width: 100%;
}

.point-section-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 12px;
  min-width: 0;
}

.point-record-section {
  display: flex;
  min-height: 0;
  flex-direction: column;
}

.point-list {
  display: grid;
  min-height: clamp(64px, 12vh, 104px);
  place-items: center;
  overflow: hidden;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: #ffffff;
}

.point-list--target {
  min-height: clamp(72px, 13vh, 112px);
}

.point-list-empty {
  color: var(--text-faint);
  font-size: 13px;
}

.point-items {
  display: flex;
  width: 100%;
  max-height: clamp(96px, 18vh, 220px);
  flex-direction: column;
  gap: 8px;
  overflow: auto;
  padding: 8px;
}

.point-item {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
  align-items: center;
  padding: 8px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
}

.point-item strong,
.point-item span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.point-item strong {
  font-size: 13px;
}

.point-item span {
  margin-top: 2px;
  color: var(--text-subtle);
  font-size: 12px;
}

.point-item-main {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}

.point-item-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.point-record-state-tag {
  flex: 0 0 auto;
  margin: 0;
}

.point-delete-button {
  width: 28px;
  min-width: 28px;
  height: 28px;
  padding: 0;
}

.point-action-button {
  width: 100%;
  min-height: 30px;
  margin: 8px 0 0;
  padding: 0 10px;
  font-size: 12px;
  line-height: 1.2;
  white-space: normal;
}

.point-action-button :deep(span) {
  min-width: 0;
  justify-content: center;
  white-space: normal;
}

.point-footer-actions {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 8px;
  flex: 0 0 auto;
  padding: clamp(8px, 1.4vh, 12px);
  border-top: 1px solid var(--border-subtle);
  background: #ffffff;
  box-shadow: 0 -8px 20px rgb(16 24 40 / 6%);
}

.point-footer-actions :deep(.el-button) {
  width: 100%;
  min-height: 30px;
  margin: 0;
  padding: 0 10px;
  font-size: 12px;
  line-height: 1.2;
  white-space: normal;
}

.point-footer-actions :deep(.el-button > span) {
  min-width: 0;
  justify-content: center;
  white-space: normal;
}

.point-preview-panel {
  position: relative;
  display: grid;
  min-width: 0;
  min-height: 0;
  place-items: center;
  overflow: hidden;
  background: #f5f7fb;
}

.point-connection-badge {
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

.point-connection-badge.connected {
  background: var(--brand);
}

.point-live-badge {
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

.point-preview-restart {
  position: absolute;
  bottom: 12px;
  left: 12px;
  z-index: 1;
}

.point-preview-alert {
  position: absolute;
  top: 52px;
  left: 50%;
  z-index: 1;
  display: inline-flex;
  max-width: min(86%, 760px);
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  transform: translateX(-50%);
  border: 1px solid #f59e0b;
  border-radius: var(--radius-sm);
  background: #fffbeb;
  color: #b45309;
  font-size: 12px;
  line-height: 1.45;
}

.point-preview-alert :deep(.el-icon) {
  flex: 0 0 auto;
  color: #f59e0b;
  font-size: 15px;
}

.point-camera-frame {
  display: block;
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}

.point-empty-preview {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  color: var(--text-faint);
  font-size: 20px;
}

.point-preview-pause-overlay {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 24px;
  background: rgba(245, 247, 251, 0.86);
  color: #344054;
  text-align: center;
}

.point-preview-pause-overlay :deep(.el-icon) {
  color: var(--brand);
  font-size: 28px;
}

.point-preview-pause-overlay strong {
  font-size: 18px;
  line-height: 1.3;
}

.point-preview-pause-overlay span {
  max-width: min(420px, 80%);
  color: var(--text-muted);
  font-size: 14px;
  line-height: 1.5;
}

@media (max-width: 1100px) {
  .point-workspace {
    grid-template-columns: 340px minmax(0, 1fr);
  }
}

@media (max-height: 760px) {
  .point-titlebar {
    min-height: 50px;
  }

  .point-panel-section {
    padding-top: 8px;
    padding-bottom: 8px;
  }

  .point-list,
  .point-list--target {
    min-height: 56px;
  }

  .point-items {
    max-height: 96px;
  }
}
</style>
