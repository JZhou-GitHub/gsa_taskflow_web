<script setup lang="ts">
import { useI18n } from "@/i18n";

defineProps<{
  title: string;
  description: string;
}>();

const { t } = useI18n();
</script>

<template>
  <section class="page-section compact-section">
    <h1>{{ t(title) }}</h1>
    <p>{{ t(description) }}</p>
  </section>
</template>
