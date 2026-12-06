<script setup lang="ts">
import "@/features/workflow/styles/components/palette.css";
import "@/features/workflow/styles/shared.css";
import { ArrowDown, ArrowRight } from "@element-plus/icons-vue";
import type { WorkflowNodeDefinition } from "@geniestudio/shared";
import type { CatalogGroupDefinition } from "@/features/workflow/composables/useNodeCatalog";
import { getWorkflowNodeIconMeta } from "@/features/workflow/utils/nodeIcons";
import { useI18n } from "@/i18n";

// 节点库侧栏：按产品语义分组展示可拖拽 / 可点击新增的节点。
// catalogGroupExpanded 是 reactive 对象，直接读取属性；其余行为由父通过 props 注入。
defineProps<{
  groupedCatalog: (CatalogGroupDefinition & { items: WorkflowNodeDefinition[] })[];
  catalogGroupExpanded: Record<CatalogGroupDefinition["key"], boolean>;
  toggleCatalogGroup: (key: CatalogGroupDefinition["key"]) => void;
  handleCatalogPointerUp: (event: PointerEvent, item: WorkflowNodeDefinition) => void;
  addNodeFromCatalog: (item: WorkflowNodeDefinition) => void;
  handleCatalogDragStart: (event: DragEvent, item: WorkflowNodeDefinition) => void;
  handleCatalogDragEnd: () => void;
  getCatalogDisplayLabel: (item: WorkflowNodeDefinition) => string;
  getCatalogDisplaySummary: (item: WorkflowNodeDefinition) => string;
}>();

const { t, td } = useI18n();
</script>

<template>
  <aside class="workflow-palette">
    <div class="workflow-panel-title">{{ t("节点库") }}</div>
    <section
      v-for="group in groupedCatalog"
      :key="group.key"
      class="workflow-palette-group"
    >
      <button
        class="workflow-palette-group__header"
        type="button"
        @click="toggleCatalogGroup(group.key)"
      >
        <el-icon>
          <component :is="catalogGroupExpanded[group.key] ? ArrowDown : ArrowRight" />
        </el-icon>
        <span>{{ t(group.label) }}</span>
      </button>

      <div v-show="catalogGroupExpanded[group.key]" class="workflow-palette-group__items">
        <button
          v-for="item in group.items"
          :key="item.type"
          class="workflow-palette-item"
          type="button"
          draggable="true"
          @pointerup="handleCatalogPointerUp($event, item)"
          @keydown.enter.prevent="addNodeFromCatalog(item)"
          @keydown.space.prevent="addNodeFromCatalog(item)"
          @dragstart="handleCatalogDragStart($event, item)"
          @dragend="handleCatalogDragEnd"
        >
          <span
            :class="[
              'workflow-palette-item__icon',
              `workflow-palette-item__icon--${getWorkflowNodeIconMeta(item.type).tone}`,
            ]"
            aria-hidden="true"
          >
            <el-icon><component :is="getWorkflowNodeIconMeta(item.type).icon" /></el-icon>
          </span>
          <span class="workflow-palette-item__content">
            <strong>{{ td(getCatalogDisplayLabel(item)) }}</strong>
            <small>{{ t(getCatalogDisplaySummary(item)) }}</small>
          </span>
        </button>
      </div>
    </section>
  </aside>
</template>
