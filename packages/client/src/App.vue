<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, watch } from "vue";
import { useI18n } from "@/i18n";
import zhCn from "element-plus/es/locale/lang/zh-cn";
import en from "element-plus/es/locale/lang/en";
import AppLayout from "@/components/AppLayout.vue";
import { AUTH_LOGOUT_STORAGE_KEY, redirectToRpaasLogin } from "@/api/client";
import { useAuthStore } from "@/stores/auth";

// Element Plus 组件（分页/日期等）的文案跟随应用当前语言；默认中文。
const { language } = useI18n();
const elementLocale = computed(() => (language.value === "zh-CN" ? zhCn : en));
const auth = useAuthStore();

// Electron 原生菜单属于主进程，语言切换时需要显式同步并重建菜单。
watch(
  language,
  (value) => {
    void window.desktopApi?.setLanguage(value).catch(() => undefined);
  },
  { immediate: true },
);

const handleStorage = (event: StorageEvent): void => {
  // 项目切换：门户或其他页签修改 curOrg 后，重新加载数据与 WS 上下文。
  if (event.key === "curOrg" && event.oldValue !== event.newValue) {
    window.location.reload();
    return;
  }
  // 退出登录：所有页签同步清理并回统一登录页。
  if (event.key === AUTH_LOGOUT_STORAGE_KEY) {
    auth.clearSession();
    redirectToRpaasLogin();
  }
};

onMounted(() => window.addEventListener("storage", handleStorage));
onBeforeUnmount(() => window.removeEventListener("storage", handleStorage));
</script>

<template>
  <el-config-provider :locale="elementLocale">
    <AppLayout />
  </el-config-provider>
</template>
