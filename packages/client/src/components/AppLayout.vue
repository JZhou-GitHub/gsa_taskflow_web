<script setup lang="ts">
import {
  DataBoard,
  Grid,
  MapLocation,
  Position,
  Setting,
  SwitchButton,
  UserFilled,
} from "@element-plus/icons-vue";
import type { Component } from "vue";
import { storeToRefs } from "pinia";
import { computed, onMounted } from "vue";
import { RouterView, useRoute } from "vue-router";
import LanguageToggle from "@/components/LanguageToggle.vue";
import { PERMISSION_CODES } from "@/auth/permissions";
import { useI18n } from "@/i18n";
import { useAuthStore } from "@/stores/auth";
import { useRuntimeStore } from "@/stores/runtime";

const route = useRoute();
const runtimeStore = useRuntimeStore();
const authStore = useAuthStore();
const { desktopInfo, error } = storeToRefs(runtimeStore);
const { session } = storeToRefs(authStore);
const { t } = useI18n();

type NavItem = {
  path: string;
  label: string;
  icon: Component;
  permission?: string;
};

type NavEntry = NavItem & {
  children?: NavItem[];
};

const baseNavItems: NavEntry[] = [
  {
    path: "/application",
    label: "应用列表",
    icon: DataBoard,
    permission: PERMISSION_CODES.applicationView,
  },
  {
    path: "/sceneManage",
    label: "场景管理",
    icon: MapLocation,
    permission: PERMISSION_CODES.sceneView,
  },
  {
    path: "/qrMappingTool",
    label: "二维码建图工具",
    icon: Grid,
    children: [
      {
        path: "/qrCodeMapping",
        label: "二维码建图",
        icon: Grid,
        permission: PERMISSION_CODES.qrMappingView,
      },
      {
        path: "/pointRecording",
        label: "点位录制",
        icon: Position,
        permission: PERMISSION_CODES.pointRecordingView,
      },
    ],
  },
];

// 菜单只负责展示；服务端仍对相同权限点做真实校验。
const navItems = computed<NavEntry[]>(() =>
  baseNavItems
    .map((item) =>
      item.children
        ? {
            ...item,
            children: item.children.filter((child) => authStore.hasPermission(child.permission)),
          }
        : item,
    )
    .filter((item) =>
      item.children ? item.children.length > 0 : authStore.hasPermission(item.permission),
    ),
);

const flatNavItems = computed(() =>
  navItems.value.flatMap((item) => (item.children ? item.children : [item])),
);

const activePath = computed(() => {
  const match = flatNavItems.value.find((item) => route.path.startsWith(item.path));
  return match?.path ?? flatNavItems.value[0]?.path ?? "/application";
});

// R-PAAS iframe 通过 ?embed=true 打开时只保留业务内容区。
const isEmbedded = computed(() => {
  const searchEmbed = new URLSearchParams(window.location.search).get("embed");
  return searchEmbed === "true" || route.query.embed === "true";
});

const hideSidebar = computed(() => Boolean(route.meta.hideSidebar) || isEmbedded.value);
const hideTopbar = computed(() => Boolean(route.meta.hideTopbar) || isEmbedded.value);

const topbarTitleMap: Record<string, string> = {
  "/application": "应用列表",
  "/sceneManage": "场景管理",
  "/qrCodeMapping": "二维码建图",
  "/pointRecording": "点位录制",
};

const topbarTitle = computed(() => {
  const match = flatNavItems.value.find((item) => route.path.startsWith(item.path));
  const key = match?.path ?? "/application";
  return topbarTitleMap[key] ?? "具身智能工作流编排平台";
});

const accountLabel = computed(() => session.value?.accountId || "已登录用户");
const roleLabel = computed(() => {
  const current = session.value;
  if (!current) return "";
  if (current.isPlatformAdmin) return "平台管理员";
  if (current.isTenantAdmin) return "公司管理员";
  if (current.isProjectAdmin) return "项目管理员";
  return "普通用户";
});

const contextLabel = computed(() => {
  const current = session.value;
  if (!current) return "";
  if (current.isPlatformAdmin) return "平台上下文";
  const parts: string[] = [];
  if (current.tenantId) parts.push(`租户 ${current.tenantId}`);
  if (current.projectId) parts.push(`项目 ${current.projectId}`);
  return parts.length ? parts.join(" · ") : "未选择项目";
});

const handleUserCommand = async (command: string): Promise<void> => {
  if (command === "logout") {
    await authStore.logout();
  }
};

onMounted(() => {
  void runtimeStore.loadDesktopInfo();
});
</script>

<template>
  <div
    :class="[
      'app-shell',
      { 'app-shell--no-sidebar': hideSidebar, 'app-shell--embedded': isEmbedded },
    ]"
  >
    <aside v-if="!hideSidebar" class="app-sidebar">
      <div class="brand-block">
        <div class="brand-title">{{ t("擎匠平台·作业编排") }}</div>
        <div class="brand-subtitle">V0.0.1</div>
      </div>

      <nav class="nav-list" :aria-label="t('主导航')">
        <el-menu
          class="nav-menu"
          :default-active="activePath"
          :default-openeds="['/qrMappingTool']"
          router
        >
        <template v-for="item in navItems" :key="item.path">
          <el-menu-item v-if="!item.children" :index="item.path">
            <el-icon><component :is="item.icon" /></el-icon>
            <span>{{ t(item.label) }}</span>
          </el-menu-item>
          <el-sub-menu v-else :index="item.path">
            <template #title>
              <el-icon><component :is="item.icon" /></el-icon>
              <span>{{ t(item.label) }}</span>
            </template>
            <el-menu-item
              v-for="child in item.children"
              :key="child.path"
              :index="child.path"
            >
              <el-icon><component :is="child.icon" /></el-icon>
              <span>{{ t(child.label) }}</span>
            </el-menu-item>
          </el-sub-menu>
        </template>
        </el-menu>
        <div v-if="navItems.length === 0" class="nav-empty">当前账号暂无可用菜单</div>
      </nav>

      <div class="sidebar-footer">
        <el-icon><Setting /></el-icon>
        <span>{{ t("Phase 0") }}</span>
      </div>
    </aside>

    <div class="app-main">
      <header v-if="!hideTopbar" class="topbar">
        <div class="topbar-title">{{ t(topbarTitle) }}</div>
        <div class="topbar-actions">
          <span v-if="contextLabel" class="context-pill">{{ contextLabel }}</span>
          <LanguageToggle />
          <el-dropdown trigger="click" @command="handleUserCommand">
            <span class="user-trigger">
              <el-icon><UserFilled /></el-icon>
              <span class="user-account">{{ accountLabel }}</span>
              <span class="user-role">{{ roleLabel }}</span>
            </span>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item disabled>{{ accountLabel }}（{{ roleLabel }}）</el-dropdown-item>
                <el-dropdown-item command="logout" divided>
                  <el-icon><SwitchButton /></el-icon>
                  退出登录
                </el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
        <!-- <div class="runtime-pill">
          <span class="status-dot" />
          <span v-if="desktopInfo">
            {{ desktopInfo.platform }} / Electron {{ desktopInfo.versions.electron }}
          </span>
          <span v-else>{{ error ?? t("读取运行环境...") }}</span>
        </div> -->
      </header>

      <main :class="['content-surface', { 'content-surface--editor': hideTopbar }]">
        <RouterView />
      </main>
    </div>
  </div>
</template>
