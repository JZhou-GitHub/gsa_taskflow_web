<script setup lang="ts">
import "@/features/workflow/styles/components/high-precision-navigation.css";
import { ArrowDown, ArrowUp, Delete, FolderOpened, Plus, Refresh } from "@element-plus/icons-vue";
import type {
  RobotHighPrecisionGridPreview,
  RobotHighPrecisionMapDetail,
  RobotHighPrecisionMapRecord,
  RobotHighPrecisionMapSnapshot,
  WorkflowNode,
} from "@geniestudio/shared";
import { ElMessage } from "element-plus";
import { computed, nextTick, ref, watch } from "vue";
import { useI18n } from "@/i18n";
import { ensureApi, getErrorMessage, getResultErrorMessage, ipcTimeout } from "@/utils/ipc";

const MAP_REQUEST_TIMEOUT_MS = 60_000;
const MAP_PREVIEW_TIMEOUT_MS = 3_000;
const MAP_PREVIEW_MAX_SIDE_BY_QUALITY = {
  fast: 64,
  high: 256,
} as const;
const DEFAULT_TARGET_POSE = "[0, 0, 0, 0, 0, 0, 1]";
type MapPreviewQuality = keyof typeof MAP_PREVIEW_MAX_SIDE_BY_QUALITY;

const props = defineProps<{
  workflowNode: WorkflowNode | null;
}>();

const { t } = useI18n();

const mapSnapshot = ref<RobotHighPrecisionMapSnapshot | null>(null);
const loadingMaps = ref(false);
const loadError = ref("");
const advancedOpen = ref(true);
const previewQuality = ref<MapPreviewQuality>("fast");
const waypointDraftRows = ref<string[]>([""]);
const mapCanvasRef = ref<HTMLCanvasElement | null>(null);

const params = computed(() => props.workflowNode?.params ?? {});
const selectedMapId = computed(() => readNumberParam("map_id"));
const selectedMapName = computed(() => readStringParam("map_name"));
const navigationMode = computed(() => readStringParam("navigation_mode") || "waypoint_id");
const selectedMapDetail = computed(() => mapSnapshot.value?.mapDetail ?? null);
const maps = computed(() => mapSnapshot.value?.maps ?? []);
const mapOptions = computed(() =>
  maps.value
    .filter((item) => typeof item.id === "number")
    .map((item) => ({
      label: buildMapLabel(item),
      value: item.id as number,
    })),
);
const waypointRows = computed(() => waypointDraftRows.value);
const guidePointOptions = computed(() => extractGuidePointOptions(selectedMapDetail.value));
const guidePointMarkers = computed(() => buildGuidePointMarkers(selectedMapDetail.value));
const hasGridPreview = computed(() =>
  isRenderableGridPreview(selectedMapDetail.value?.gridMap?.preview),
);
const mapStats = computed(() => buildMapStats(selectedMapDetail.value));
const mapPreviewMaxSide = computed(() => MAP_PREVIEW_MAX_SIDE_BY_QUALITY[previewQuality.value]);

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

const readNumberParam = (key: string): number | null => {
  const value = params.value[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
};

const updateNavigationMode = (value: string | number | boolean) => {
  const mode = value === "absolute_pose" ? "absolute_pose" : "waypoint_id";
  updateParam("navigation_mode", mode);
};

const fetchMaps = async (mapId?: number) => {
  const api = ensureApi(window.robotApi, "robotApi");
  if (!api) {
    return;
  }

  loadingMaps.value = true;
  loadError.value = "";
  try {
    const result = await ipcTimeout(
      "读取高精度地图",
      api.getHighPrecisionMaps({
        mapId,
        includePreview: true,
        previewMaxSide: mapPreviewMaxSide.value,
        previewTimeoutMs: MAP_PREVIEW_TIMEOUT_MS,
      }),
      MAP_REQUEST_TIMEOUT_MS,
      "请确认 executor 在线且 GDK 可用",
    );
    if (!result.ok) {
      throw new Error(getResultErrorMessage(result));
    }

    mapSnapshot.value = result.data;
    applySelectedMap(result.data);
    ElMessage.success(t("高精度地图已读取"));
  } catch (error) {
    loadError.value = getErrorMessage(error, t("高精度地图读取失败"));
    ElMessage.error(loadError.value);
  } finally {
    loadingMaps.value = false;
  }
};

const updatePreviewQuality = async (value: string | number | boolean) => {
  const nextQuality: MapPreviewQuality = value === "high" ? "high" : "fast";
  if (nextQuality === previewQuality.value) {
    return;
  }
  previewQuality.value = nextQuality;
  if (selectedMapDetail.value && !loadingMaps.value) {
    await fetchMaps(selectedMapId.value ?? undefined);
  }
};

const updateSelectedMap = async (mapId: number | string | boolean) => {
  if (typeof mapId !== "number") {
    return;
  }
  updateParam("map_id", mapId);
  const cachedMap = maps.value.find((item) => item.id === mapId);
  updateParam("map_name", cachedMap?.name ?? "");
  await fetchMaps(mapId);
};

const applySelectedMap = (snapshot: RobotHighPrecisionMapSnapshot) => {
  const detail = snapshot.mapDetail;
  const fallbackMap = snapshot.maps.find((item) => item.id === snapshot.selectedMapId);
  const mapId = detail?.id ?? fallbackMap?.id ?? snapshot.selectedMapId ?? null;
  const mapName = detail?.name || fallbackMap?.name || "";
  if (typeof mapId === "number") {
    updateParam("map_id", mapId);
  }
  updateParam("map_name", mapName);
};

const updateWaypoint = (index: number, value: string | number | boolean) => {
  const rows = [...waypointDraftRows.value];
  rows[index] = String(value ?? "").trim();
  commitWaypointRows(rows);
};

const addWaypoint = () => {
  commitWaypointRows([...waypointDraftRows.value, ""]);
};

const removeWaypoint = (index: number) => {
  const rows = waypointDraftRows.value.filter((_row, rowIndex) => rowIndex !== index);
  commitWaypointRows(rows.length > 0 ? rows : [""]);
};

const updateTargetPose = (value: string) => {
  updateParam("target_pose", value);
};

const updateTimeout = (value: number | undefined) => {
  updateParam("timeout", typeof value === "number" && Number.isFinite(value) ? value : 50);
};

const ensureDefaults = () => {
  if (!props.workflowNode) {
    return;
  }
  if (!readStringParam("navigation_mode")) {
    updateParam("navigation_mode", "waypoint_id");
  }
  if (!readStringParam("waypoint_ids")) {
    updateParam("waypoint_ids", "1");
  }
  if (!readStringParam("target_pose")) {
    updateParam("target_pose", DEFAULT_TARGET_POSE);
  }
  if (typeof props.workflowNode.params.timeout !== "number") {
    updateParam("timeout", 50);
  }
};

const commitWaypointRows = (rows: string[]) => {
  const draftRows = rows.length > 0 ? rows : [""];
  waypointDraftRows.value = draftRows;
  updateParam(
    "waypoint_ids",
    draftRows
      .map((item) => item.trim())
      .filter(Boolean)
      .join("\n"),
  );
};

const syncWaypointRowsFromParams = () => {
  const rows = parseWaypointIds(params.value.waypoint_ids);
  waypointDraftRows.value = rows.length > 0 ? rows : [""];
};

const buildMapLabel = (map: RobotHighPrecisionMapRecord): string => {
  const name = map.name || t("未命名地图");
  const idText = typeof map.id === "number" ? `ID ${map.id}` : t("未知ID");
  return map.isCurrMap ? `${name} (${idText} · ${t("当前地图")})` : `${name} (${idText})`;
};

const buildMapStats = (detail: RobotHighPrecisionMapDetail | null): Array<{
  label: string;
  value: string;
}> => {
  if (!detail) {
    return [];
  }
  const grid = detail.gridMap;
  return [
    {
      label: t("栅格尺寸"),
      value: grid?.width && grid.height ? `${grid.width} x ${grid.height}` : "-",
    },
    {
      label: t("分辨率"),
      value: typeof grid?.resolution === "number" ? `${grid.resolution} m` : "-",
    },
    { label: t("栅格数据"), value: formatGridDataLength(grid) },
    { label: t("墙壁"), value: String(detail.walls?.count ?? 0) },
    { label: t("引导点"), value: String(detail.guidePoints?.count ?? 0) },
    { label: t("不可行区域"), value: String(detail.infeasibleAreas?.count ?? 0) },
  ];
};

const formatGridDataLength = (
  grid: RobotHighPrecisionMapDetail["gridMap"] | null | undefined,
): string => {
  const length = grid?.dataLength ?? 0;
  const expected = grid?.expectedDataLength;
  if (typeof expected === "number" && expected > 0 && expected !== length) {
    return `${length} / ${expected}`;
  }
  return String(length);
};

const renderMapPreview = async () => {
  await nextTick();
  const canvas = mapCanvasRef.value;
  const preview = selectedMapDetail.value?.gridMap?.preview;
  if (!canvas || !isRenderableGridPreview(preview)) {
    return;
  }

  canvas.width = preview.width;
  canvas.height = preview.height;
  const context = canvas.getContext("2d");
  if (!context) {
    return;
  }

  const imageData = context.createImageData(preview.width, preview.height);
  const data = preview.data;
  for (let row = 0; row < preview.height; row += 1) {
    const sourceRow = preview.height - 1 - row;
    for (let column = 0; column < preview.width; column += 1) {
      const sourceIndex = sourceRow * preview.width + column;
      const targetIndex = (row * preview.width + column) * 4;
      const [red, green, blue, alpha] = occupancyColor(data[sourceIndex] ?? -1);
      imageData.data[targetIndex] = red;
      imageData.data[targetIndex + 1] = green;
      imageData.data[targetIndex + 2] = blue;
      imageData.data[targetIndex + 3] = alpha;
    }
  }
  context.imageSmoothingEnabled = false;
  context.putImageData(imageData, 0, 0);
};

const isRenderableGridPreview = (
  preview: RobotHighPrecisionGridPreview | null | undefined,
): preview is RobotHighPrecisionGridPreview & { data: number[] } => {
  if (!preview || preview.width <= 0 || preview.height <= 0 || !Array.isArray(preview.data)) {
    return false;
  }
  return preview.data.length >= preview.width * preview.height;
};

const occupancyColor = (value: number): [number, number, number, number] => {
  if (value < 0) {
    return [226, 232, 242, 255];
  }
  if (value >= 65) {
    return [31, 45, 61, 255];
  }
  const intensity = Math.max(0, Math.min(1, value / 100));
  const channel = Math.round(252 - intensity * 76);
  return [channel, Math.round(channel + 2), 255, 255];
};

const buildGuidePointMarkers = (
  detail: RobotHighPrecisionMapDetail | null,
): Array<{
  key: string;
  label: string;
  title: string;
  left: string;
  top: string;
}> => {
  const sample = detail?.guidePoints?.sample;
  const grid = detail?.gridMap;
  const resolution = grid?.resolution;
  if (!Array.isArray(sample) || !grid || typeof resolution !== "number" || resolution <= 0) {
    return [];
  }

  return sample.flatMap((item, index) => {
    const position = readGuidePointPosition(item);
    if (!position) {
      return [];
    }
    const projected = projectMapPoint({
      point: position,
      origin: grid.origin,
      resolution,
      width: grid.preview?.sourceWidth ?? grid.width,
      height: grid.preview?.sourceHeight ?? grid.height,
    });
    if (!projected) {
      return [];
    }
    const id = readGuidePointText(item, ["id", "point_id", "pointId", "name"]) || String(index + 1);
    return [
      {
        key: `${id}-${index}`,
        label: id,
        title: `${t("航点ID")} ${id}`,
        left: `${projected.left}%`,
        top: `${projected.top}%`,
      },
    ];
  });
};

const readGuidePointPosition = (value: unknown): { x: number; y: number } | null => {
  const record = readRecord(value);
  if (!record) {
    return null;
  }
  const pose = readRecord(record.pt) ?? readRecord(record.pose) ?? record;
  const position = readRecord(pose.position) ?? readRecord(record.position);
  const x = readNumberValue(position?.x ?? record.x);
  const y = readNumberValue(position?.y ?? record.y);
  if (x === null || y === null) {
    return null;
  }
  return { x, y };
};

const projectMapPoint = ({
  point,
  origin,
  resolution,
  width,
  height,
}: {
  point: { x: number; y: number };
  origin: Record<string, unknown> | null | undefined;
  resolution: number;
  width: number | null | undefined;
  height: number | null | undefined;
}): { left: number; top: number } | null => {
  if (!width || !height || width <= 0 || height <= 0) {
    return null;
  }
  const originRecord = readRecord(origin);
  const originPosition = readRecord(originRecord?.position);
  const originOrientation = readRecord(originRecord?.orientation);
  const originX = readNumberValue(originPosition?.x) ?? 0;
  const originY = readNumberValue(originPosition?.y) ?? 0;
  const yaw = readYaw(originOrientation);
  const dx = point.x - originX;
  const dy = point.y - originY;
  // OccupancyGrid 的 origin 可能带朝向；投影到 UI 前先把世界坐标反变换回栅格坐标。
  const gridX = (Math.cos(yaw) * dx + Math.sin(yaw) * dy) / resolution;
  const gridY = (-Math.sin(yaw) * dx + Math.cos(yaw) * dy) / resolution;
  return {
    left: clamp((gridX / width) * 100, 0, 100),
    top: clamp(100 - (gridY / height) * 100, 0, 100),
  };
};

const readYaw = (orientation: Record<string, unknown> | null): number => {
  if (!orientation) {
    return 0;
  }
  const x = readNumberValue(orientation.x) ?? 0;
  const y = readNumberValue(orientation.y) ?? 0;
  const z = readNumberValue(orientation.z) ?? 0;
  const w = readNumberValue(orientation.w) ?? 1;
  return Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
};

const readRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const readNumberValue = (value: unknown): number | null => {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim()) {
    const numberValue = Number(value);
    return Number.isFinite(numberValue) ? numberValue : null;
  }
  return null;
};

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const parseWaypointIds = (value: unknown): string[] => {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof value !== "string") {
    return [];
  }
  return value
    .split(/[\n,，]+/u)
    .map((item) => item.trim())
    .filter(Boolean);
};

const extractGuidePointOptions = (
  detail: RobotHighPrecisionMapDetail | null,
): Array<{ label: string; value: string }> => {
  const sample = detail?.guidePoints?.sample;
  if (!Array.isArray(sample)) {
    return [];
  }
  return sample.flatMap((item, index) => {
    const id = readGuidePointText(item, ["id", "point_id", "pointId", "name"]);
    if (!id) {
      return [];
    }
    return [
      {
        label: `${id} (${t("引导点")} ${index + 1})`,
        value: id,
      },
    ];
  });
};

const readGuidePointText = (value: unknown, keys: string[]): string => {
  if (typeof value === "string" || typeof value === "number") {
    return String(value).trim();
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return "";
  }
  const record = value as Record<string, unknown>;
  for (const key of keys) {
    const raw = record[key];
    if (typeof raw === "string" || typeof raw === "number") {
      const text = String(raw).trim();
      if (text) {
        return text;
      }
    }
  }
  return "";
};

watch(
  () => props.workflowNode,
  () => {
    ensureDefaults();
    syncWaypointRowsFromParams();
    mapSnapshot.value = null;
    loadError.value = "";
  },
  { immediate: true },
);

watch(
  () => selectedMapDetail.value?.gridMap?.preview,
  () => {
    void renderMapPreview();
  },
  { flush: "post" },
);
</script>

<template>
  <div class="workflow-hpn-config">
    <div class="workflow-hpn-actions">
      <el-select
        v-if="mapOptions.length > 0"
        class="workflow-hpn-map-select"
        :model-value="selectedMapId"
        filterable
        :placeholder="t('请选择地图')"
        :loading="loadingMaps"
        @update:model-value="updateSelectedMap"
      >
        <el-option
          v-for="option in mapOptions"
          :key="option.value"
          :label="option.label"
          :value="option.value"
        />
      </el-select>
      <div class="workflow-hpn-preview-quality">
        <span>{{ t("预览精度") }}</span>
        <el-radio-group
          class="workflow-hpn-preview-quality__control"
          size="small"
          :model-value="previewQuality"
          :disabled="loadingMaps"
          @update:model-value="updatePreviewQuality"
        >
          <el-radio-button label="fast">{{ t("快速") }}</el-radio-button>
          <el-radio-button label="high">{{ t("高清") }}</el-radio-button>
        </el-radio-group>
      </div>
      <el-button
        round
        :icon="Refresh"
        :loading="loadingMaps"
        @click="fetchMaps(selectedMapId ?? undefined)"
      >
        {{ t("从真机获取地图") }}
      </el-button>
    </div>

    <section class="workflow-hpn-map-preview">
      <template v-if="selectedMapDetail">
        <div class="workflow-hpn-map-canvas" aria-hidden="true">
          <canvas
            v-if="hasGridPreview"
            ref="mapCanvasRef"
            class="workflow-hpn-map-canvas__grid"
          />
          <div v-else class="workflow-hpn-grid-layer" />
          <span
            v-for="marker in guidePointMarkers"
            :key="marker.key"
            class="workflow-hpn-guide-point"
            :style="{ left: marker.left, top: marker.top }"
            :data-label="marker.label"
            :title="marker.title"
          />
        </div>
        <div class="workflow-hpn-map-summary">
          <div class="workflow-hpn-map-title">
            <strong>{{ selectedMapName || selectedMapDetail.name || t("未命名地图") }}</strong>
            <span v-if="selectedMapId !== null">ID {{ selectedMapId }}</span>
          </div>
          <div class="workflow-hpn-map-stats">
            <span v-for="item in mapStats" :key="item.label">
              {{ item.label }} {{ item.value }}
            </span>
          </div>
        </div>
      </template>
      <div v-else class="workflow-hpn-empty">
        <el-icon><FolderOpened /></el-icon>
        <span>{{ t("暂无地图，请点击「从真机获取地图」") }}</span>
      </div>
    </section>

    <p v-if="loadError" class="workflow-hpn-error">{{ loadError }}</p>

    <el-divider />

    <section class="workflow-hpn-nav-type">
      <div class="workflow-hpn-field-label">
        <span>{{ t("导航类型") }}</span>
        <span class="workflow-hpn-required" aria-hidden="true">*</span>
      </div>
      <el-radio-group
        class="workflow-hpn-segmented"
        :model-value="navigationMode"
        @update:model-value="updateNavigationMode"
      >
        <el-radio-button label="waypoint_id">{{ t("航点ID") }}</el-radio-button>
        <el-radio-button label="absolute_pose">{{ t("绝对位置") }}</el-radio-button>
      </el-radio-group>
    </section>

    <section v-if="navigationMode === 'waypoint_id'" class="workflow-hpn-section">
      <h3>{{ t("航点数据") }}</h3>
      <div
        v-for="(waypoint, index) in waypointRows"
        :key="index"
        class="workflow-hpn-waypoint-row"
      >
        <el-form-item :label="t('航点 {index}', { index: index + 1 })">
          <el-select
            :model-value="waypoint"
            filterable
            allow-create
            default-first-option
            :placeholder="t('请输入航点ID')"
            @update:model-value="updateWaypoint(index, $event)"
          >
            <el-option
              v-for="option in guidePointOptions"
              :key="option.value"
              :label="option.label"
              :value="option.value"
            />
          </el-select>
        </el-form-item>
        <el-button
          text
          circle
          :icon="Delete"
          :aria-label="t('删除航点')"
          :disabled="waypointRows.length <= 1"
          @click="removeWaypoint(index)"
        />
      </div>
      <el-button text class="workflow-hpn-add-waypoint" :icon="Plus" @click="addWaypoint">
        {{ t("新增航点ID") }}
      </el-button>
    </section>

    <section v-else class="workflow-hpn-section">
      <h3>{{ t("绝对位置") }}</h3>
      <el-form-item :label="t('目标位姿')" required>
        <el-input
          :model-value="readStringParam('target_pose')"
          type="textarea"
          :rows="3"
          :placeholder="t('例如: [x, y, z, qx, qy, qz, qw]')"
          @update:model-value="updateTargetPose"
        />
      </el-form-item>
    </section>

    <section class="workflow-hpn-section workflow-hpn-section--advanced">
      <button type="button" class="workflow-hpn-section-toggle" @click="advancedOpen = !advancedOpen">
        <span>{{ t("高级配置") }}</span>
        <el-icon>
          <ArrowUp v-if="advancedOpen" />
          <ArrowDown v-else />
        </el-icon>
      </button>
      <div v-if="advancedOpen" class="workflow-hpn-advanced-body">
        <el-form-item :label="t('超时时长(s)')">
          <el-input-number
            :model-value="Number(params.timeout ?? 50)"
            :min="1"
            :step="1"
            controls-position="right"
            @update:model-value="updateTimeout"
          />
        </el-form-item>
      </div>
    </section>
  </div>
</template>
