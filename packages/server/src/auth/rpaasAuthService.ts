import {
  GSA_PORTAL,
  type OrgContext,
  type RpaasAuthSession,
} from "@geniestudio/shared";

export class AuthError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code = "AUTH_ERROR",
  ) {
    super(message);
    this.name = "AuthError";
  }
}

export interface RpaasResponseBody<T = unknown> {
  code?: number;
  message?: string;
  data?: T | null;
  [key: string]: unknown;
}

const authEnabled = (): boolean => process.env.AUTH_ENABLED !== "false";
const cookieName = (): string => process.env.AUTH_COOKIE_NAME || "NEXBOT_SID";
const rpaasBaseUrl = (): string => (process.env.RPAAS_BASE_URL || "").replace(/\/+$/, "");
const timeoutMs = (): number => Number(process.env.RPAAS_TIMEOUT_MS) || 5000;

export const isAuthEnabled = authEnabled;

export const parseCookies = (header: string | undefined): Record<string, string> => {
  const cookies: Record<string, string> = {};
  if (!header) {
    return cookies;
  }
  for (const item of header.split(";")) {
    const separator = item.indexOf("=");
    if (separator <= 0) {
      continue;
    }
    const key = item.slice(0, separator).trim();
    const value = item.slice(separator + 1).trim();
    if (!key) {
      continue;
    }
    try {
      cookies[key] = decodeURIComponent(value);
    } catch {
      cookies[key] = value;
    }
  }
  return cookies;
};

export const hasSessionCookie = (cookieHeader: string | undefined): boolean =>
  Boolean(cookieHeader && parseCookies(cookieHeader)[cookieName()]);

export const readOrgHeaders = (headers: {
  [key: string]: string | string[] | undefined;
}): OrgContext => {
  const read = (key: string): string | null => {
    const value = headers[key.toLowerCase()] ?? headers[key];
    const normalized = Array.isArray(value) ? value[0] : value;
    return normalized?.trim() ? normalized.trim() : null;
  };
  return {
    tenantId: read("x-tenant-id"),
    projectId: read("x-project-id"),
  };
};

export const readOrgQuery = (url: string | undefined): OrgContext => {
  const parsed = new URL(url || "/", "http://localhost");
  return {
    tenantId: parsed.searchParams.get("tenantId")?.trim() || null,
    projectId: parsed.searchParams.get("projectId")?.trim() || null,
  };
};

const localDevelopmentSession = (): RpaasAuthSession => ({
  accountId: "local-development",
  tenantId: null,
  projectId: null,
  permissions: ["*"],
  isPlatformAdmin: true,
  isTenantAdmin: false,
  isProjectAdmin: false,
});

const normalizeSession = (data: Partial<RpaasAuthSession> | null | undefined): RpaasAuthSession => ({
  accountId: typeof data?.accountId === "string" ? data.accountId : "",
  tenantId: data?.tenantId ?? null,
  projectId: data?.projectId ?? null,
  permissions: Array.isArray(data?.permissions)
    ? data.permissions.filter((item): item is string => typeof item === "string")
    : [],
  isPlatformAdmin: Boolean(data?.isPlatformAdmin),
  isTenantAdmin: Boolean(data?.isTenantAdmin),
  isProjectAdmin: Boolean(data?.isProjectAdmin),
});

const callRpaas = async <T = unknown>(options: {
  path: string;
  method?: "GET" | "POST";
  cookieHeader?: string;
  org?: OrgContext;
  query?: Record<string, string>;
}): Promise<{ status: number; body: RpaasResponseBody<T> | null }> => {
  if (!rpaasBaseUrl()) {
    throw new AuthError(503, "未配置 RPAAS_BASE_URL", "AUTH_CONFIG_ERROR");
  }

  const url = new URL(`${rpaasBaseUrl()}${options.path}`);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    url.searchParams.set(key, value);
  }

  const headers = new Headers();
  if (options.cookieHeader) {
    headers.set("cookie", options.cookieHeader);
  }
  if (options.org?.tenantId) {
    headers.set("X-Tenant-Id", options.org.tenantId);
  }
  if (options.org?.projectId) {
    headers.set("X-Project-Id", options.org.projectId);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs());
  try {
    const response = await fetch(url, {
      method: options.method ?? "GET",
      headers,
      signal: controller.signal,
    });
    const body = (await response.json().catch(() => null)) as RpaasResponseBody<T> | null;
    return { status: response.status, body };
  } catch (error) {
    const message = error instanceof Error && error.name === "AbortError"
      ? "R-PAAS 鉴权服务请求超时"
      : "R-PAAS 鉴权服务暂时不可用";
    throw new AuthError(503, message, "AUTH_SERVICE_UNAVAILABLE");
  } finally {
    clearTimeout(timeout);
  }
};

const assertRpaasSuccess = <T>(
  status: number,
  body: RpaasResponseBody<T> | null,
): RpaasResponseBody<T> => {
  const code = body?.code ?? status;
  if (status === 200 && code === 200 && body) {
    return body;
  }
  const normalizedStatus = code === 200 ? status : code;
  const message = body?.message || `R-PAAS 请求失败（HTTP ${status}）`;
  if (normalizedStatus === 401 || normalizedStatus === 403 || normalizedStatus === 404) {
    throw new AuthError(normalizedStatus, message);
  }
  throw new AuthError(503, message, "AUTH_SERVICE_UNAVAILABLE");
};

export const introspect = async (
  cookieHeader: string | undefined,
  org: OrgContext,
): Promise<RpaasAuthSession> => {
  if (!authEnabled()) {
    return localDevelopmentSession();
  }
  if (!hasSessionCookie(cookieHeader)) {
    throw new AuthError(401, "未登录或登录已过期", "UNAUTHORIZED");
  }
  const { status, body } = await callRpaas<Partial<RpaasAuthSession>>({
    path: process.env.RPAAS_INTROSPECT_PATH || "/api/auth/introspect",
    cookieHeader,
    org,
  });
  const result = assertRpaasSuccess(status, body);
  return normalizeSession(result.data ?? undefined);
};

export interface RpaasProject {
  id: string;
  name: string;
  code: string;
  projectRole?: string;
}

export const getProjects = async (
  cookieHeader: string | undefined,
  org: OrgContext,
): Promise<RpaasProject[]> => {
  if (!authEnabled()) {
    return [];
  }
  if (!hasSessionCookie(cookieHeader)) {
    throw new AuthError(401, "未登录或登录已过期", "UNAUTHORIZED");
  }
  const { status, body } = await callRpaas<unknown>({
    path: "/api/me/projects",
    cookieHeader,
    org: { tenantId: org.tenantId, projectId: null },
  });
  const projects = Array.isArray(body) ? body : assertRpaasSuccess(status, body).data;
  if (status === 200 && Array.isArray(projects)) {
    return projects.filter((item): item is RpaasProject =>
      Boolean(item)
      && typeof item === "object"
      && typeof (item as RpaasProject).id === "string"
      && typeof (item as RpaasProject).name === "string"
      && typeof (item as RpaasProject).code === "string",
    ).map((item) => ({
      id: item.id,
      name: item.name,
      code: item.code,
      ...(typeof item.projectRole === "string" ? { projectRole: item.projectRole } : {}),
    }));
  }
  assertRpaasSuccess(status, body as RpaasResponseBody<unknown> | null);
  throw new AuthError(503, "R-PAAS 项目列表响应格式无效", "AUTH_SERVICE_UNAVAILABLE");
};

export const getPermissions = async (
  cookieHeader: string | undefined,
  org: OrgContext,
): Promise<RpaasResponseBody> => {
  if (!authEnabled()) {
    return {
      code: 200,
      message: "ok",
      data: {
        tenantId: null,
        projectId: null,
        permissions: ["*"],
        portals: {},
      },
    };
  }
  const { status, body } = await callRpaas({
    path: process.env.RPAAS_PERMISSIONS_PATH || "/api/me/permissions",
    cookieHeader,
    org,
    query: { portal: GSA_PORTAL },
  });
  return assertRpaasSuccess(status, body);
};

export const logoutRpaas = async (cookieHeader: string | undefined): Promise<void> => {
  if (!authEnabled() || !hasSessionCookie(cookieHeader)) {
    return;
  }
  await callRpaas({
    path: process.env.RPAAS_LOGOUT_PATH || "/api/auth/logout",
    method: "POST",
    cookieHeader,
  }).catch(() => undefined);
};
