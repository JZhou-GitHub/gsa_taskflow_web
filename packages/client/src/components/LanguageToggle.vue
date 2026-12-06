<script setup lang="ts">
import { SwitchButton } from "@element-plus/icons-vue";
import { useI18n } from "@/i18n";

const { languageToggleTitle, nextLanguageLabel, toggleLanguage } = useI18n();
</script>

<template>
  <el-tooltip :content="languageToggleTitle" placement="bottom">
    <el-button
      class="language-toggle-button"
      size="small"
      :title="languageToggleTitle"
      :aria-label="languageToggleTitle"
      @click="toggleLanguage"
    >
      {{ nextLanguageLabel }}
    </el-button>
  </el-tooltip>
</template>
