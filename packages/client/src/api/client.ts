/**
 * 统一 HTTP 客户端：携带 R-PAAS Cookie 和组织提示，统一处理 401 回跳。
 */
const ORG_STORAGE_KEY = "curOrg";
export const AUTH_LOGOUT_STORAGE_KEY = "gsa:logout-at";

export interface OrgContext {
  tenantId: string | null;
  projectId: string | null;
}

export interface ApiFetchOptions {
  redirectOn401?: boolean;
  skipOrgHeaders?: boolean;
}

export interface ApiResponseBody<T = unknown> {
  code: number;
  message: string;
  data: T | null;
}

const apiBase = (): string => (import.meta.env.VITE_API_BASE_URL || "").trim();
let redirectingToLogin = false;

export function apiUrl(path: string): string {
  const normalized = path.replace(/^\/+/, "");
  const base = apiBase();
  if (base) {
    return `${base.replace(/\/+$/, "")}/${normalized}`;
  }
  // 同时支持根路径开发和 /orchestration/gsa/ 这类统一前缀部署。
  return new URL(normalized, document.baseURI).toString();
}

let urlContextConsumed = false;
let explicitUrlContext = false;

export function hasExplicitUrlContext(): boolean {
  readOrgContext();
  return explicitUrlContext;
}

export function consumeUrlContext(): void {
  explicitUrlContext = false;
}

export function readOrgContext(): OrgContext {
  if (!urlContextConsumed) {
    urlContextConsumed = true;
    const page = new URL(window.location.href);
    const hashQuery = new URLSearchParams(page.hash.split("?")[1] || "");
    const value = (key: string) => hashQuery.get(key) ?? page.searchParams.get(key);
    if (value("tenantId") !== null || value("projectId") !== null) {
      explicitUrlContext = true;
      writeOrgContext({ tenantId: value("tenantId")?.trim() || null, projectId: value("projectId")?.trim() || null });
    }
  }
  try {
    const raw = localStorage.getItem(ORG_STORAGE_KEY);
    if (!raw) {
      return { tenantId: null, projectId: null };
    }
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const tenantId = parsed.tenentId ?? parsed.tenantId;
    const projectId = parsed.projectId;
    return {
      tenantId: typeof tenantId === "string" && tenantId ? tenantId : null,
      projectId: typeof projectId === "string" && projectId ? projectId : null,
    };
  } catch {
    return { tenantId: null, projectId: null };
  }
}

export function writeOrgContext(context: Partial<OrgContext>): void {
  const payload = {
    projectId: context.projectId ?? null,
    tenentId: context.tenantId ?? null,
    tenantId: context.tenantId ?? null,
  };
  localStorage.setItem(ORG_STORAGE_KEY, JSON.stringify(payload));
}

function buildHeaders(init?: RequestInit, skipOrgHeaders = false): Headers {
  const headers = new Headers(init?.headers);
  if (init?.body && typeof init.body === "string" && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (skipOrgHeaders) {
    return headers;
  }
  const org = readOrgContext();
  if (org.tenantId) {
    headers.set("X-Tenant-Id", org.tenantId);
  }
  if (org.projectId) {
    headers.set("X-Project-Id", org.projectId);
  }
  return headers;
}

export function redirectToRpaasLogin(topLevel = false): void {
  if (redirectingToLogin) {
    return;
  }
  redirectingToLogin = true;
  const configured = (import.meta.env.VITE_RPAAS_LOGIN_URL || "/orchestration/login").trim();
  const loginUrl = new URL(configured, window.location.origin);
  const returnParam = (import.meta.env.VITE_RPAAS_RETURN_PARAM || "redirect").trim();
  // R-PAAS 登录页通过门户路由回跳，子应用地址会被门户当成自身路由而显示 404，
  // 因此默认回到门户首页；GSA 由编排中心菜单进入。
  const returnPath = (import.meta.env.VITE_RPAAS_REDIRECT_PATH || "/dashboard").trim();
  if (returnPath) {
    loginUrl.searchParams.set(returnParam, returnPath);
  }
  if (topLevel && window.top && window.top !== window) {
    // 跨域或 sandbox 可能禁止自动导航，保留可由用户点击的顶层登录入口。
    const notice = document.createElement("div");
    notice.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:white;display:grid;place-content:center;padding:24px";
    const link = document.createElement("a");
    link.href = loginUrl.toString();
    link.target = "_top";
    link.textContent = "登录已失效，点击前往统一登录";
    notice.append(link);
    document.body.append(notice);
    try {
      window.top.location.href = loginUrl.toString();
    } catch {
      redirectingToLogin = false;
    }
    return;
  }
  window.location.replace(loginUrl.toString());
}

export async function apiFetch(
  path: string,
  init?: RequestInit,
  options: ApiFetchOptions = {},
): Promise<Response> {
  const response = await fetch(apiUrl(path), {
    ...init,
    headers: buildHeaders(init, options.skipOrgHeaders),
    credentials: "include",
  });

  if (response.status === 401 && options.redirectOn401 !== false) {
    redirectToRpaasLogin(true);
  }
  return response;
}

export async function readApiBody<T>(response: Response): Promise<ApiResponseBody<T> | null> {
  try {
    return (await response.json()) as ApiResponseBody<T>;
  } catch {
    return null;
  }
}
