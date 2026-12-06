<script setup lang="ts">
import "@/features/workflow/styles/components/qr-pose.css";
import { Refresh } from "@element-plus/icons-vue";
import type {
  PointRecordingPointRecord,
  QrMappingProjectList,
  QrMappingProjectRecord,
  QrMappingProjectSnapshot,
  WorkflowNode,
} from "@geniestudio/shared";
import { ElMessage } from "element-plus";
import { computed, onMounted, ref, watch } from "vue";
import { useI18n } from "@/i18n";
import { ensureExecutorMqttConnected } from "@/utils/executorConnection";
import { ensureApi, getErrorMessage, getResultErrorMessage, ipcTimeout } from "@/utils/ipc";

const ROBOT_SERIAL_STORAGE_KEY = "gsa_qr_mapping_robot_serial";
const PROJECT_LIST_TIMEOUT_MS = 15_000;
const PROJECT_SNAPSHOT_TIMEOUT_MS = 15_000;
const ROBOT_IDENTITY_TIMEOUT_MS = 3_000;

const props = defineProps<{
  workflowNode: WorkflowNode | null;
}>();
const { t } = useI18n();

const projects = ref<QrMappingProjectRecord[]>([]);
const projectList = ref<QrMappingProjectList | null>(null);
const projectSnapshot = ref<QrMappingProjectSnapshot | null>(null);
const identityLoading = ref(false);
const loadingProjects = ref(false);
const loadingSnapshot = ref(false);
const loadError = ref("");

const params = computed(() => props.workflowNode?.params ?? {});
const robotSerial = computed(() => readStringParam("robot_serial"));
const selectedProjectName = computed(() => readStringParam("project_name"));
const selectedInitialPhotoName = computed(() => readStringParam("initial_photo_point_name"));
const selectedProjectStatus = computed(() => projectSnapshot.value?.projectStatus ?? "");
const selectedProjectRecorded = computed(
  () => selectedProjectStatus.value === "recorded" || selectedProjectStatus.value === "",
);
const selectedProjectStatusLabel = computed(() =>
  selectedProjectStatus.value
    ? t(PROJECT_STATUS_LABELS[selectedProjectStatus.value] ?? selectedProjectStatus.value)
    : "",
);

const PROJECT_STATUS_LABELS: Record<string, string> = {
  not_found: "新项目",
  empty: "空项目",
  captured: "已有图片",
  mapped: "已建图",
  recording_dirty: "点位草稿待提交",
  recorded: "已录制点位",
  busy: "处理中",
};

const projectOptions = computed(() =>
  projects.value.map((project) => ({
    label: buildProjectLabel(project),
    value: project.projectName,
  })),
);

const initialPhotoOptions = computed(() =>
  (projectSnapshot.value?.initialPhotoPoints ?? []).map((point) => ({
    label: point.localizationReady && selectedProjectRecorded.value
      ? point.pointName
      : `${point.pointName} (${t("草稿")})`,
    value: point.pointName,
    disabled: !point.localizationReady || !selectedProjectRecorded.value,
  })),
);

const selectedInitialPhoto = computed(() =>
  (projectSnapshot.value?.initialPhotoPoints ?? []).find(
    (point) => point.pointName === selectedInitialPhotoName.value,
  ),
);

const projectTargetPointNames = computed(() =>
  (projectSnapshot.value?.targetPoints ?? [])
    .map((point) => point.pointName)
    .filter((name) => typeof name === "string" && name.trim()),
);

const remoteProjectPath = computed(() => projectSnapshot.value?.projectRoot ?? "");

const updateParam = (key: string, value: unknown) => {
  if (!props.workflowNode) {
    return;
  }
  props.workflowNode.params[key] = value;
};

const readStringParam = (key: string): string => {
  const value = params.value[key];
  return typeof value === "string" ? value.trim() : "";
};

const updateRobotSerial = (value: string) => {
  updateParam("robot_serial", value.trim());
  if (value.trim()) {
    localStorage.setItem(ROBOT_SERIAL_STORAGE_KEY, value.trim());
  }
};

const updateProject = async (projectName: string) => {
  updateParam("project_name", projectName);
  updateParam("initial_photo_point_name", "");
  updateParam("map_name", "");
  updateParam("targetPointNames", []);
  projectSnapshot.value = null;
  if (projectName) {
    await loadProjectSnapshot();
  }
};

const updateInitialPhoto = (pointName: string) => {
  updateParam("initial_photo_point_name", pointName);
  const point = (projectSnapshot.value?.initialPhotoPoints ?? []).find(
    (item) => item.pointName === pointName,
  );
  if (!point?.localizationReady || !selectedProjectRecorded.value) {
    updateParam("initial_photo_point_name", "");
    updateParam("map_name", "");
    updateParam("targetPointNames", []);
    ElMessage.warning(t("点位录制存在未提交修改，请先提交录制"));
    return;
  }
  applyInitialPhotoMetadata(point);
};

const applyInitialPhotoMetadata = (point?: PointRecordingPointRecord) => {
  const mapName = point?.mapName || projectSnapshot.value?.activeMapName || "";
  const arm = point?.arm === "right_arm" ? "right_arm" : "left_arm";
  updateParam("map_name", mapName);
  updateParam("arm", arm);
  updateParam("camera_id", point?.cameraId || (arm === "right_arm" ? "hand_right_color" : "hand_left_color"));
  updateParam("targetPointNames", readInitialPhotoTargetPointNames(point));
};

const ensureConnection = async (): Promise<boolean> => {
  try {
    // 二维码项目/点位都存放在远端 executor，读取前先确保 MQTT 已连接。
    await ensureExecutorMqttConnected({
      clientId: "ansrobex-studio-qr-pose-config",
      allowDefault: false,
    });
    return true;
  } catch (error) {
    loadError.value = getErrorMessage(error, t("Executor 未连接，无法读取二维码项目"));
    ElMessage.error(loadError.value);
    return false;
  }
};

const loadProjects = async () => {
  const api = ensureApi(window.qrMappingApi, "qrMappingApi");
  if (!api) {
    return;
  }
  if (!(await ensureConnection())) {
    return;
  }
  let serial = robotSerial.value.trim();
  if (!serial) {
    await refreshRobotIdentity({ silent: true });
    serial = robotSerial.value.trim();
    if (!serial) {
      ElMessage.warning(t("请先填写机器人 SN"));
      return;
    }
  }
  loadingProjects.value = true;
  loadError.value = "";
  try {
    const result = await ipcTimeout(
      "读取二维码项目列表",
      api.listProjects({ robotSerial: serial }),
      PROJECT_LIST_TIMEOUT_MS,
    );
    if (!result.ok) {
      throw new Error(getResultErrorMessage(result));
    }
    projectList.value = result.data;
    projects.value = result.data.projects;
    if (selectedProjectName.value) {
      await loadProjectSnapshot();
    }
  } catch (error) {
    loadError.value = getErrorMessage(error, t("二维码项目列表读取失败"));
    ElMessage.error(loadError.value);
  } finally {
    loadingProjects.value = false;
  }
};

const refreshRobotIdentity = async (options: { silent?: boolean } = {}): Promise<boolean> => {
  const api = ensureApi(window.robotApi, "robotApi", !options.silent);
  if (!api) {
    return false;
  }

  identityLoading.value = true;
  try {
    const result = await ipcTimeout(
      "读取机器人身份",
      api.getRobotIdentity({ timeoutMs: ROBOT_IDENTITY_TIMEOUT_MS }),
      PROJECT_LIST_TIMEOUT_MS,
    );
    if (!result.ok) {
      if (!options.silent) {
        ElMessage.warning(getResultErrorMessage(result));
      }
      return false;
    }
    const serial = readIdentitySerial(result.data);
    if (!serial) {
      if (!options.silent) {
        ElMessage.warning(t("机器人身份响应未包含有效 SN"));
      }
      return false;
    }
    updateRobotSerial(serial);
    return true;
  } catch (error) {
    if (!options.silent) {
      ElMessage.warning(getErrorMessage(error, t("机器人身份读取失败")));
    }
    return false;
  } finally {
    identityLoading.value = false;
  }
};

const loadProjectSnapshot = async () => {
  const api = ensureApi(window.qrMappingApi, "qrMappingApi", false);
  if (!api || !robotSerial.value || !selectedProjectName.value) {
    return;
  }
  loadingSnapshot.value = true;
  loadError.value = "";
  try {
    const result = await ipcTimeout(
      "读取二维码项目快照",
      api.getProjectSnapshot({
        robotSerial: robotSerial.value,
        projectName: selectedProjectName.value,
        imageLimit: 1,
      }),
      PROJECT_SNAPSHOT_TIMEOUT_MS,
    );
    if (!result.ok) {
      throw new Error(getResultErrorMessage(result));
    }
    projectSnapshot.value = result.data;
    if (!selectedInitialPhotoName.value) {
      updateParam("targetPointNames", []);
      return;
    }
    if (selectedInitialPhoto.value?.localizationReady && selectedProjectRecorded.value) {
      applyInitialPhotoMetadata(selectedInitialPhoto.value);
      return;
    }
    updateParam("initial_photo_point_name", "");
    updateParam("map_name", "");
    updateParam("targetPointNames", []);
  } catch (error) {
    loadError.value = getErrorMessage(error, t("二维码项目快照读取失败"));
    ElMessage.error(loadError.value);
  } finally {
    loadingSnapshot.value = false;
  }
};

const ensureDefaults = () => {
  if (!props.workflowNode) {
    return;
  }
  if (!readStringParam("arm")) {
    updateParam("arm", "left_arm");
  }
  if (!readStringParam("camera_id")) {
    updateParam("camera_id", "hand_left_color");
  }
  if (typeof props.workflowNode.params.timeout !== "number") {
    updateParam("timeout", 60);
  }
  if (typeof props.workflowNode.params.min_markers !== "number") {
    updateParam("min_markers", 3);
  }
  if (typeof props.workflowNode.params.return_to_initial_photo_pose !== "boolean") {
    updateParam("return_to_initial_photo_pose", true);
  }
  if (typeof props.workflowNode.params.return_pose_speed !== "number") {
    updateParam("return_pose_speed", 0.03);
  }
  if (typeof props.workflowNode.params.return_pose_timeout !== "number") {
    updateParam("return_pose_timeout", 50);
  }
  if (!Array.isArray(props.workflowNode.params.targetPointNames)) {
    updateParam("targetPointNames", []);
  }
};

const readIdentitySerial = (identity: { robotSerial?: string; suggestedRobotSerial?: string; robotAid?: string }): string =>
  (identity.robotSerial || identity.suggestedRobotSerial || identity.robotAid || "").trim();

const readInitialPhotoTargetPointNames = (point?: PointRecordingPointRecord): string[] => {
  const names = Array.isArray(point?.targetPointNames) ? point.targetPointNames : [];
  const normalized = names
    .filter((name): name is string => typeof name === "string" && Boolean(name.trim()))
    .map((name) => name.trim());
  return normalized.length > 0 ? normalized : projectTargetPointNames.value;
};

const buildProjectLabel = (project: QrMappingProjectRecord): string => {
  const counts = t("{photoCount}拍照/{targetCount}目标", {
    photoCount: project.initialPhotoPointCount,
    targetCount: project.targetPointCount,
  });
  return `${project.projectName} (${counts})`;
};

watch(
  () => props.workflowNode,
  () => {
    ensureDefaults();
    projects.value = [];
    projectList.value = null;
    projectSnapshot.value = null;
    if (robotSerial.value) {
      void loadProjects();
    }
  },
  { immediate: true },
);

onMounted(() => {
  ensureDefaults();
});
</script>

<template>
  <div class="workflow-qr-pose-config">
    <el-form-item :label="t('机器人 SN')" required>
      <el-input
        :model-value="robotSerial"
        :placeholder="t('请输入机器人 SN')"
        :disabled="identityLoading"
        @update:model-value="updateRobotSerial"
      />
    </el-form-item>

    <el-form-item :label="t('项目')" required>
      <div class="workflow-qr-pose-inline">
        <el-select
          :model-value="selectedProjectName"
          filterable
          :loading="loadingProjects"
          :placeholder="t('请选择项目')"
          @update:model-value="updateProject"
        >
          <el-option
            v-for="option in projectOptions"
            :key="option.value"
            :label="option.label"
            :value="option.value"
          />
        </el-select>
        <el-button
          :icon="Refresh"
          :loading="loadingProjects || identityLoading"
          @click="loadProjects"
        />
      </div>
    </el-form-item>

    <el-form-item :label="t('点位配置')" required>
      <el-select
        :model-value="selectedInitialPhotoName"
        filterable
        :loading="loadingSnapshot"
        :placeholder="t('请选择点位配置')"
        @update:model-value="updateInitialPhoto"
      >
        <el-option
          v-for="option in initialPhotoOptions"
          :key="option.value"
          :label="option.label"
          :value="option.value"
          :disabled="option.disabled"
        />
      </el-select>
    </el-form-item>

    <div v-if="remoteProjectPath" class="workflow-qr-pose-meta">
      <span>{{ remoteProjectPath }}</span>
      <span v-if="selectedProjectStatusLabel">{{ selectedProjectStatusLabel }}</span>
      <span>{{ t("{count} 个目标点位", { count: projectTargetPointNames.length }) }}</span>
    </div>
    <p v-if="loadError" class="workflow-qr-pose-error">{{ loadError }}</p>
  </div>
</template>
