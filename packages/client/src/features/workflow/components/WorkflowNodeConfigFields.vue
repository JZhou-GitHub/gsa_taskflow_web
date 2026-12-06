<script setup lang="ts">
import type { NodeConfigFieldDefinition, WorkflowNode } from "@geniestudio/shared";
import { toRef } from "vue";
import { useNodeConfigField } from "@/features/workflow/composables/useNodeConfigField";
import { useI18n } from "@/i18n";

// 通用节点配置字段表单（select / number / boolean / textarea / code / text）。
// 直接读写传入的 workflowNode.params，与画布状态保持同一份响应式数据。
const props = defineProps<{
  workflowNode: WorkflowNode | null;
  fields: NodeConfigFieldDefinition[];
}>();

const {
  getConfigFieldValue,
  getStringConfigFieldValue,
  getNumberConfigFieldValue,
  getBooleanConfigFieldValue,
  updateConfigFieldValue,
  getConfigFieldRows,
} = useNodeConfigField(toRef(props, "workflowNode"));
const { t } = useI18n();
</script>

<template>
  <el-form-item
    v-for="field in fields"
    :key="field.key"
    :label="t(field.label)"
    :required="field.required"
  >
    <el-select
      v-if="field.type === 'select'"
      :model-value="getConfigFieldValue(field)"
      @update:model-value="updateConfigFieldValue(field, $event)"
    >
      <el-option
        v-for="option in field.options ?? []"
        :key="String(option.value)"
        :label="t(option.label)"
        :value="option.value"
      />
    </el-select>
    <el-input-number
      v-else-if="field.type === 'number'"
      :model-value="getNumberConfigFieldValue(field)"
      :min="field.min"
      :max="field.max"
      :step="field.step ?? 1"
      @update:model-value="updateConfigFieldValue(field, $event)"
    />
    <el-switch
      v-else-if="field.type === 'boolean'"
      :model-value="getBooleanConfigFieldValue(field)"
      @update:model-value="updateConfigFieldValue(field, $event)"
    />
    <el-input
      v-else-if="field.type === 'textarea' || field.type === 'code'"
      :class="{ 'workflow-code-input': field.type === 'code' }"
      :model-value="getStringConfigFieldValue(field)"
      type="textarea"
      :rows="getConfigFieldRows(field)"
      :placeholder="field.placeholder ? t(field.placeholder) : undefined"
      @update:model-value="updateConfigFieldValue(field, $event)"
    />
    <el-input
      v-else
      :model-value="getStringConfigFieldValue(field)"
      :placeholder="field.placeholder ? t(field.placeholder) : undefined"
      @update:model-value="updateConfigFieldValue(field, $event)"
    />
    <div v-if="field.description" class="workflow-field-hint">
      {{ t(field.description) }}
    </div>
  </el-form-item>
</template>
