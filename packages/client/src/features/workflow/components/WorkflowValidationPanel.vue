<script setup lang="ts">
import "@/features/workflow/styles/components/validation.css";
import "@/features/workflow/styles/shared.css";
import type { DagValidationIssue } from "@geniestudio/shared";
import { useI18n } from "@/i18n";

// DAG 校验面板：展示校验状态与问题列表，点击可定位到对应节点 / 连线。
defineProps<{
  valid: boolean;
  errorCount: number;
  issues: DagValidationIssue[];
}>();

defineEmits<{
  focus: [issue: DagValidationIssue];
}>();

const { t, td } = useI18n();
</script>

<template>
  <div class="workflow-validation-panel">
    <div class="workflow-panel-title">{{ t("校验") }}</div>
    <div
      :class="[
        'workflow-validation-status',
        valid ? 'workflow-validation-status--ok' : 'workflow-validation-status--error',
      ]"
    >
      {{ valid ? t("DAG 可以生成 taskflow YAML") : t("{count} 个错误待处理", { count: errorCount }) }}
    </div>
    <ul v-if="issues.length" class="workflow-validation-list">
      <li
        v-for="(issue, index) in issues"
        :key="`${issue.code}-${issue.nodeId ?? issue.edgeId ?? index}`"
        :class="`workflow-validation-list__item--${issue.severity}`"
      >
        <button
          type="button"
          class="workflow-validation-item"
          :disabled="!issue.nodeId && !issue.edgeId"
          @click="$emit('focus', issue)"
        >
          <strong>{{ issue.severity === "error" ? t("错误") : t("警告") }}</strong>
          <span>{{ td(issue.message) }}</span>
        </button>
      </li>
    </ul>
  </div>
</template>
