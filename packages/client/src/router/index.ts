import { createRouter, createWebHashHistory } from "vue-router";
import ApplicationPage from "@/pages/ApplicationPage.vue";
import ForbiddenPage from "@/pages/ForbiddenPage.vue";
import PlaceholderPage from "@/pages/PlaceholderPage.vue";
import PointRecordingPage from "@/pages/PointRecordingPage.vue";
import QrCodeMappingPage from "@/pages/QrCodeMappingPage.vue";
import WorkflowPage from "@/pages/WorkflowPage.vue";
import { PERMISSION_CODES } from "@/auth/permissions";
import { redirectToRpaasLogin } from "@/api/client";
import { useAuthStore } from "@/stores/auth";

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: "/", redirect: "/application" },
    {
      path: "/application",
      component: ApplicationPage,
      meta: { permission: PERMISSION_CODES.applicationView },
    },
    {
      path: "/workflow/:appId?",
      component: WorkflowPage,
      meta: {
        hideSidebar: true,
        hideTopbar: true,
        permission: PERMISSION_CODES.applicationView,
      },
    },
    {
      path: "/sceneManage",
      component: PlaceholderPage,
      props: { title: "", description: "后续接入真实场景列表和重定位状态。" },
      meta: { permission: PERMISSION_CODES.sceneView },
    },
    {
      path: "/qrCodeMapping",
      component: QrCodeMappingPage,
      meta: { hideTopbar: true, permission: PERMISSION_CODES.qrMappingView },
    },
    {
      path: "/pointRecording",
      component: PointRecordingPage,
      meta: { hideTopbar: true, permission: PERMISSION_CODES.pointRecordingView },
    },
    { path: "/forbidden", component: ForbiddenPage, meta: { public: true } },
  ],
});

// 页面隐藏菜单不构成安全边界；直接 URL 也按同一权限点拒绝。
router.beforeEach(async (to) => {
  if (to.meta.public) {
    return true;
  }
  const auth = useAuthStore();
  if (!auth.initialized) {
    await auth.loadSession();
  }
  if (!auth.session) {
    if (auth.sessionStatus === 401) {
      redirectToRpaasLogin(true);
      return false;
    }
    return { path: "/forbidden", query: { from: to.fullPath } };
  }

  const permission = to.meta.permission;
  if (typeof permission === "string" && !auth.hasPermission(permission)) {
    return { path: "/forbidden", query: { from: to.fullPath } };
  }
  return true;
});
