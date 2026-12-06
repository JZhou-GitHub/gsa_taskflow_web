import { defineStore } from "pinia";
import {
  hasGsaPermission,
  type RpaasAuthSession,
} from "@geniestudio/shared";
import {
  AUTH_LOGOUT_STORAGE_KEY,
  apiFetch,
  consumeUrlContext,
  hasExplicitUrlContext,
  type ApiResponseBody,
  readApiBody,
  readOrgContext,
  redirectToRpaasLogin,
  writeOrgContext,
} from "@/api/client";

export type AuthSession = RpaasAuthSession;

interface AuthState {
  session: AuthSession | null;
  initialized: boolean;
  loading: boolean;
  sessionError: string | null;
  sessionStatus: number | null;
}

const normalizeSession = (data: Partial<AuthSession>): AuthSession => ({
  accountId: typeof data.accountId === "string" ? data.accountId : "",
  tenantId: data.tenantId ?? null,
  projectId: data.projectId ?? null,
  permissions: Array.isArray(data.permissions) ? data.permissions : [],
  isPlatformAdmin: Boolean(data.isPlatformAdmin),
  isTenantAdmin: Boolean(data.isTenantAdmin),
  isProjectAdmin: Boolean(data.isProjectAdmin),
});

export const useAuthStore = defineStore("auth", {
  state: (): AuthState => ({
    session: null,
    initialized: false,
    loading: false,
    sessionError: null,
    sessionStatus: null,
  }),
  getters: {
    isAuthenticated: (state): boolean => Boolean(state.session),
    permissions: (state): string[] => state.session?.permissions ?? [],
  },
  actions: {
    /** 读取当前会话；401 仅返回未登录，由路由守卫统一回跳。 */
    async loadSession(force = false): Promise<AuthSession | null> {
      if (this.initialized && !force) {
        return this.session;
      }
      this.loading = true;
      this.sessionStatus = null;
      this.sessionError = null;
      const explicitContext = hasExplicitUrlContext();
      const rejectSession = (response: Response, body: ApiResponseBody<unknown> | null) => {
        this.session = null;
        this.sessionStatus = response.status;
        const message = body?.message || `会话校验失败（HTTP ${response.status}）`;
        this.sessionError = explicitContext && response.status !== 401
          ? `链接指定的租户或项目无法访问，不会自动切换到其他项目。${message}`
          : message;
      };
      try {
        let response = await apiFetch("api/auth/session", undefined, {
          redirectOn401: false,
        });
        let body = await readApiBody<AuthSession>(response);

        // 只有缓存的旧组织可回退；显式链接必须保留原始访问意图。
        if (
          !explicitContext &&
          !(response.ok && body?.code === 200) &&
          (response.status === 403 || response.status === 404)
        ) {
          const org = readOrgContext();
          if (org.tenantId || org.projectId) {
            writeOrgContext({ tenantId: null, projectId: null });
            response = await apiFetch("api/auth/session", undefined, {
              redirectOn401: false,
              skipOrgHeaders: true,
            });
            body = await readApiBody<AuthSession>(response);
          }
        }
        if (!response.ok || body?.code !== 200 || !body.data) {
          rejectSession(response, body);
          return null;
        }

        let session = normalizeSession(body.data);
        writeOrgContext({ tenantId: session.tenantId, projectId: session.projectId });
        if (session.tenantId && !session.projectId && !session.isPlatformAdmin) {
          const projectsResponse = await apiFetch("api/auth/projects", undefined, {
            redirectOn401: false,
          });
          type Project = { id: string; name: string; code: string; projectRole?: string };
          const projectsBody = await projectsResponse.json().catch(() => null) as Project[] | ApiResponseBody<Project[]> | null;
          const projects = Array.isArray(projectsBody) ? projectsBody : projectsBody?.data;
          if (!projectsResponse.ok || (!Array.isArray(projectsBody) && projectsBody?.code !== 200)) {
            rejectSession(projectsResponse, Array.isArray(projectsBody) ? null : projectsBody);
            return null;
          }
          const project = projects?.[0];
          if (!project?.id) {
            this.session = null;
            this.sessionStatus = 403;
            this.sessionError = "当前租户下没有可访问的项目，请联系管理员分配项目权限。";
            return null;
          }
          writeOrgContext({ tenantId: session.tenantId, projectId: project.id });
          response = await apiFetch("api/auth/session", undefined, { redirectOn401: false });
          body = await readApiBody<AuthSession>(response);
          if (!response.ok || body?.code !== 200 || !body.data) {
            rejectSession(response, body);
            return null;
          }
          session = normalizeSession(body.data);
          if (session.projectId !== project.id) {
            this.session = null;
            this.sessionStatus = 403;
            this.sessionError = "项目会话校验失败，请重新选择项目或联系管理员。";
            return null;
          }
          writeOrgContext({ tenantId: session.tenantId, projectId: session.projectId });
        }
        this.session = session;
        this.sessionStatus = 200;
        consumeUrlContext();
        await this.loadPermissions();
      } catch (error) {
        this.session = null;
        this.sessionStatus = null;
        this.sessionError = error instanceof Error ? error.message : "会话校验请求失败";
      } finally {
        this.loading = false;
        this.initialized = true;
      }
      return this.session;
    },

    async loadPermissions(): Promise<void> {
      if (!this.session) {
        return;
      }
      try {
        const response = await apiFetch("api/auth/permissions", undefined, {
          redirectOn401: false,
        });
        const body = await readApiBody<{ permissions?: string[] }>(response);
        if (response.ok && body?.code === 200 && body.data) {
          this.session = {
            ...this.session,
            permissions: Array.isArray(body.data.permissions)
              ? body.data.permissions
              : this.session.permissions,
          };
        }
      } catch {
        // introspect 已包含有效权限点；菜单接口临时不可用时保留会话权限。
      }
    },

    async logout(): Promise<void> {
      try {
        await apiFetch("api/auth/logout", { method: "POST" }, { redirectOn401: false });
      } catch {
        // 网络异常也清理本地状态，R-PAAS 登录页会要求重新建立会话。
      }
      this.clearSession();
      localStorage.setItem(AUTH_LOGOUT_STORAGE_KEY, String(Date.now()));
      redirectToRpaasLogin();
    },

    clearSession(): void {
      this.session = null;
      this.initialized = true;
    },

    hasPermission(code?: string | null): boolean {
      return hasGsaPermission(this.session, code);
    },
  },
});
