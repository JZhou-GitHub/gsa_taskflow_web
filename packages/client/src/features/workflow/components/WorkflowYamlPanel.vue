<script setup lang="ts">
import "@/features/workflow/styles/components/yaml.css";
import "@/features/workflow/styles/shared.css";
import { useI18n } from "@/i18n";
// taskflow YAML 预览面板：DAG 校验通过后生成，支持复制到剪贴板。
defineProps<{
  yamlPreview: string;
}>();

defineEmits<{
  copy: [];
}>();

const { t } = useI18n();
</script>

<template>
  <div class="workflow-yaml-panel">
    <div class="workflow-yaml-header">
      <div class="workflow-panel-title">{{ t("taskflow YAML") }}</div>
      <el-button size="small" :disabled="!yamlPreview" @click="$emit('copy')">
        {{ t("复制") }}
      </el-button>
    </div>
    <pre class="workflow-yaml-preview">{{ yamlPreview || t("完成 DAG 校验后生成 YAML") }}</pre>
  </div>
</template>
