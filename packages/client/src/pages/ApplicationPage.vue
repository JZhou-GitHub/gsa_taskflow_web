<script setup lang="ts">
import {
  parseTaskflowYamlToWorkflowDag,
  type Application,
  type CreateApplicationInput,
  type UpdateApplicationInput,
} from "@geniestudio/shared";
import { FolderOpened, Plus, Refresh, Search } from "@element-plus/icons-vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { computed, onMounted, reactive, ref } from "vue";
import { useRouter } from "vue-router";
import { useI18n } from "@/i18n";
import { getResultErrorMessage } from "@/utils/ipc";

// 应用管理是一期入口页：负责本地应用 CRUD，并把用户带到对应应用的工作流编排页面。
// DAG 和 taskflow YAML 都挂在 Application 记录下，避免早期就拆出复杂项目/任务模型。
type FormModel = CreateApplicationInput & {
  id?: string;
};

const router = useRouter();
const { locale, t } = useI18n();

// 页面状态按“列表、搜索、弹窗表单、保存中”拆开，保持模板绑定直观。
const rows = ref<Application[]>([]);
const total = ref(0);
const loading = ref(false);
const keyword = ref("");
const dialogVisible = ref(false);
const saving = ref(false);
const importing = ref(false);

// 分页状态：keyword 变化时回到第 1 页，切换页码/每页条数时按当前条件重新拉取。
const page = ref(1);
const pageSize = ref(20);
const pageSizeOptions = [10, 20, 50, 100];

const form = reactive<FormModel>({
  name: "",
  description: "",
});

const isEditing = computed(() => Boolean(form.id));

// 数据库存储使用英文枚举，页面只负责展示中文标签。
const statusLabels: Record<Application["status"], string> = {
  draft: "草稿",
  published: "已发布",
  archived: "已归档",
};

const getStatusLabel = (application: Application) => t(statusLabels[application.status]);

// Renderer 不直接访问 SQLite；所有数据操作都必须通过 preload 暴露的 dbApi。
const ensureDbApi = () => {
  if (!window.dbApi) {
    ElMessage.error(t("未检测到 dbApi，请确认当前运行在 Electron 桌面环境中"));
    return null;
  }

  return window.dbApi;
};

const ensureDesktopApi = () => {
  if (!window.desktopApi) {
    ElMessage.error(t("未检测到 desktopApi，请确认当前运行在 Electron 桌面环境中"));
    return null;
  }

  return window.desktopApi;
};

// 表格里只展示到分钟，保留足够的排序/识别信息，避免时间列过长。
const formatTime = (value: string) =>
  new Intl.DateTimeFormat(locale.value, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));

const resetForm = () => {
  form.id = undefined;
  form.name = "";
  form.description = "";
};

// 当前页面分页拉取应用列表；Repository 侧按 keyword/page/pageSize 走 SQL LIMIT/OFFSET。
const loadApplications = async () => {
  const dbApi = ensureDbApi();
  if (!dbApi) {
    return;
  }

  loading.value = true;
  const result = await dbApi.listApplications({
    keyword: keyword.value,
    page: page.value,
    pageSize: pageSize.value,
  });

  if (result.ok) {
    rows.value = result.data.items;
    total.value = result.data.total;
  } else {
    ElMessage.error(getResultErrorMessage(result));
  }

  loading.value = false;
};

// 搜索条件变化时回到第一页，避免停留在已失效的页码。
const onKeywordSearch = () => {
  page.value = 1;
  void loadApplications();
};

// 重置：清空搜索关键词，回到第一页并重新拉取完整列表。
const onReset = () => {
  keyword.value = "";
  page.value = 1;
  void loadApplications();
};

const onPageChange = (value: number) => {
  page.value = value;
  void loadApplications();
};

const onPageSizeChange = (value: number) => {
  pageSize.value = value;
  page.value = 1;
  void loadApplications();
};

const openCreateDialog = () => {
  resetForm();
  dialogVisible.value = true;
};

const openEditDialog = (application: Application) => {
  form.id = application.id;
  form.name = application.name;
  form.description = application.description;
  dialogVisible.value = true;
};

const saveApplication = async () => {
  const dbApi = ensureDbApi();
  if (!dbApi) {
    return;
  }

  if (!form.name.trim()) {
    ElMessage.warning(t("请输入应用名称"));
    return;
  }

  saving.value = true;

  // 创建和编辑共用同一个表单，只在提交前收敛成仓储需要的输入。
  const input = {
    name: form.name.trim(),
    description: form.description?.trim() ?? "",
  };

  const result = form.id
    ? await dbApi.updateApplication({ id: form.id, ...input } satisfies UpdateApplicationInput)
    : await dbApi.addApplication(input);

  saving.value = false;

  if (!result.ok) {
    ElMessage.error(getResultErrorMessage(result));
    return;
  }

  ElMessage.success(isEditing.value ? t("应用已更新") : t("应用已创建"));
  dialogVisible.value = false;
  await loadApplications();
};

const importTaskflowYaml = async () => {
  const desktopApi = ensureDesktopApi();
  const dbApi = ensureDbApi();
  if (!desktopApi || !dbApi) {
    return;
  }

  importing.value = true;
  try {
    const selectedResult = await desktopApi.selectTaskflowYamlFile();
    if (!selectedResult.ok) {
      ElMessage.error(getResultErrorMessage(selectedResult));
      return;
    }
    if (!selectedResult.data) {
      return;
    }

    const imported = parseTaskflowYamlToWorkflowDag(selectedResult.data.content);
    const baseName = selectedResult.data.fileName.replace(/\.(ya?ml)$/i, "");
    const appName = baseName.trim() || imported.appExecutionId || t("导入工作流");
    const description = t("从 {fileName} 导入", { fileName: selectedResult.data.fileName });

    const createResult = await dbApi.addApplication({
      name: await resolveImportedApplicationName(dbApi, appName),
      description,
    });
    if (!createResult.ok) {
      ElMessage.error(getResultErrorMessage(createResult));
      return;
    }

    const updateResult = await dbApi.updateApplication({
      id: createResult.data,
      dag: imported.dag,
      taskflowYaml: selectedResult.data.content,
    });
    if (!updateResult.ok) {
      ElMessage.error(getResultErrorMessage(updateResult));
      return;
    }

    ElMessage.success(
      t("已导入 {nodeCount} 个节点、{transitionCount} 条连线", {
        nodeCount: imported.importedNodeCount,
        transitionCount: imported.importedTransitionCount,
      }),
    );
    await loadApplications();
    void router.push(`/workflow/${createResult.data}`);
  } catch (error) {
    ElMessage.error(error instanceof Error ? t(error.message) : t("导入 YAML 失败"));
  } finally {
    importing.value = false;
  }
};

const resolveImportedApplicationName = async (
  dbApi: NonNullable<typeof window.dbApi>,
  baseName: string,
): Promise<string> => {
  const listResult = await dbApi.listApplications({ page: 1, pageSize: 100 });
  if (!listResult.ok) {
    return baseName;
  }

  const existingNames = new Set(listResult.data.items.map((item) => item.name));
  if (!existingNames.has(baseName)) {
    return baseName;
  }

  let suffix = 2;
  while (existingNames.has(`${baseName}-${suffix}`)) {
    suffix += 1;
  }
  return `${baseName}-${suffix}`;
};

const deleteApplication = async (application: Application) => {
  const dbApi = ensureDbApi();
  if (!dbApi) {
    return;
  }

  try {
    await ElMessageBox.confirm(
      t("确认删除应用「{name}」？删除后不会在列表中显示。", { name: application.name }),
      t("删除应用"),
      {
      confirmButtonText: t("删除"),
      cancelButtonText: t("取消"),
      type: "warning",
      },
    );
  } catch {
    return;
  }

  // Repository 做软删除，删除后的应用不会在默认列表中显示。
  const result = await dbApi.deleteApplication(application.id);
  if (result.ok) {
    ElMessage.success(t("应用已删除"));
    await loadApplications();
  } else {
    ElMessage.error(getResultErrorMessage(result));
  }
};

// 应用 ID 是工作流页面加载 DAG/YAML 的唯一入口参数。
const openWorkflow = (application: Application) => {
  void router.push(`/workflow/${application.id}`);
};

onMounted(() => {
  void loadApplications();
});
</script>

<template>
  <section class="page-section application-page">
    <div class="section-header">
      <div class="header-left">
        <el-input
          v-model="keyword"
          class="search-input"
          clearable
          :prefix-icon="Search"
          :placeholder="t('搜索应用')"
          @clear="onKeywordSearch"
          @keyup.enter="onKeywordSearch"
        />
        <el-button :icon="Search" type="primary" @click="onKeywordSearch">{{ t("搜索") }}</el-button>
        <el-button :icon="Refresh" @click="onReset">{{ t("重置") }}</el-button>
      </div>
      <div class="header-right">
        <el-button :icon="FolderOpened" :loading="importing" @click="importTaskflowYaml">
          {{ t("导入") }}
        </el-button>
        <el-button type="primary" :icon="Plus" @click="openCreateDialog">{{ t("新建应用") }}</el-button>
      </div>
    </div>

    <el-table
      v-loading="loading"
      :data="rows"
      height="540"
      class="application-table"
      :empty-text="t('暂无应用，点击右上角创建第一个工作流应用')"
      @row-dblclick="openWorkflow"
    >
      <el-table-column prop="name" :label="t('应用名称')" min-width="150" />
      <el-table-column prop="description" :label="t('描述')" min-width="200" show-overflow-tooltip />
      <!-- <el-table-column :label="t('状态')" width="120">
        <template #default="{ row }">
          <el-tag type="info">{{ getStatusLabel(row) }}</el-tag>
        </template>
      </el-table-column> -->
      <el-table-column :label="t('创建时间')" width="150">
        <template #default="{ row }">
          {{ formatTime(row.createdAt) }}
        </template>
      </el-table-column>
      <el-table-column :label="t('更新时间')" width="150">
        <template #default="{ row }">
          {{ formatTime(row.updatedAt) }}
        </template>
      </el-table-column>
      <el-table-column :label="t('操作')" width="240" fixed="right">
        <template #default="{ row }">
          <el-button text type="primary" @click="openWorkflow(row)">{{ t("查看") }}</el-button>
          <el-button text type="primary" @click="openEditDialog(row)">{{ t("编辑") }}</el-button>
          <el-button text type="danger"  @click="deleteApplication(row)">{{ t("删除") }}</el-button>
        </template>
      </el-table-column>
    </el-table>

    <div class="table-pagination">
      <el-pagination
        v-model:current-page="page"
        v-model:page-size="pageSize"
        :page-sizes="pageSizeOptions"
        :total="total"
        layout="total, sizes, prev, pager, next, jumper"
        background
        @current-change="onPageChange"
        @size-change="onPageSizeChange"
      />
    </div>

    <el-dialog v-model="dialogVisible" :title="isEditing ? t('编辑应用') : t('新建应用')" width="520px">
      <el-form label-position="top" @submit.prevent>
        <el-form-item :label="t('应用名称')" required>
          <el-input v-model="form.name" maxlength="40" show-word-limit :placeholder="t('例如：二维码抓取应用')" />
        </el-form-item>
        <el-form-item :label="t('描述')">
          <el-input
            v-model="form.description"
            maxlength="160"
            :placeholder="t('补充应用用途、场景或机器人配置')"
            show-word-limit
            type="textarea"
            :rows="4"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">{{ t("取消") }}</el-button>
        <el-button type="primary" :loading="saving" @click="saveApplication">{{ t("保存") }}</el-button>
      </template>
    </el-dialog>
  </section>
</template>

<style scoped>
/* 应用列表表格整体缩一号字体，表头与数据行统一 13px，操作按钮沿用继承。 */
.application-table :deep(.el-table__header th),
.application-table :deep(.el-table__body td) {
  font-size: 13px;
}

/* 表头标题颜色 */
.application-table :deep(.el-table__header th) {
  color: rgba(0, 0, 0, 0.8);
}

/* 操作栏按钮文字统一蓝色，字体缩一号 */
.application-table :deep(.el-button--primary.is-text),
.application-table :deep(.el-button--danger.is-text) {
  --el-button-text-color: #667fcc;
  font-size: 13px;
}

.application-page {
  min-height: 0;
}

/* 搜索栏左对齐，操作按钮右对齐，section-header 本身已有 justify-content: space-between。 */
.header-left,
.header-right {
  display: flex;
  min-width: 0;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}

.header-left {
  flex: 1 1 360px;
}

.header-right {
  flex: 0 1 auto;
  justify-content: flex-end;
}

.header-left .search-input {
  flex: 1 1 220px;
  min-width: 180px;
}

@media (max-width: 1180px) {
  .header-left,
  .header-right {
    width: 100%;
  }
}
</style>
