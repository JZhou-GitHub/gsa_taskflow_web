import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  GSA_PERMISSION_CODES,
  IPC_CHANNELS,
  type RpaasAuthSession,
} from "@geniestudio/shared";
import {
  AuthError,
  getProjects,
  introspect,
  parseCookies,
} from "./rpaasAuthService";
import { authorizeRpc } from "./rpcAuthorization";
import { buildScopeCondition, requireWriteOwner, scopeIncludes } from "./scope";

const session = (overrides: Partial<RpaasAuthSession> = {}): RpaasAuthSession => ({
  accountId: "account-1",
  tenantId: "tenant-a",
  projectId: "project-a",
  permissions: [GSA_PERMISSION_CODES.applicationView],
  isPlatformAdmin: false,
  isTenantAdmin: false,
  isProjectAdmin: false,
  ...overrides,
});

afterEach(() => {
  delete process.env.AUTH_ENABLED;
  delete process.env.RPAAS_BASE_URL;
});

test("parseCookies 解析 R-PAAS 会话 Cookie", () => {
  assert.deepEqual(parseCookies("a=1; NEXBOT_SID=hello%20world"), {
    a: "1",
    NEXBOT_SID: "hello world",
  });
});

test("introspect 转发 Cookie 和组织头并返回可信会话", async () => {
  process.env.AUTH_ENABLED = "true";
  process.env.RPAAS_BASE_URL = "http://rpaas.test";
  let capturedHeaders: Headers | undefined;
  let capturedUrl = "";
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url: any, init: any) => {
    capturedUrl = String(url);
    capturedHeaders = init.headers as Headers;
    return new Response(JSON.stringify({
      code: 200,
      message: "ok",
      data: session(),
    }), { status: 200 });
  };
  try {
    const result = await introspect("NEXBOT_SID=abc", {
      tenantId: "tenant-a",
      projectId: "project-a",
    });
    assert.equal(result.accountId, "account-1");
    assert.equal(capturedHeaders?.get("cookie"), "NEXBOT_SID=abc");
    assert.equal(capturedHeaders?.get("X-Tenant-Id"), "tenant-a");
    assert.equal(capturedHeaders?.get("X-Project-Id"), "project-a");
    assert.equal(capturedUrl, "http://rpaas.test/api/auth/introspect");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("getProjects 返回 R-PAAS 真实数组并按租户转发", async () => {
  process.env.AUTH_ENABLED = "true";
  process.env.RPAAS_BASE_URL = "http://rpaas.test";
  const originalFetch = globalThis.fetch;
  let capturedHeaders: Headers | undefined;
  let capturedUrl = "";
  globalThis.fetch = async (url: any, init: any) => {
    capturedUrl = String(url);
    capturedHeaders = init.headers as Headers;
    return new Response(JSON.stringify([
      { id: "project-1", name: "项目一", code: "p1", projectRole: "owner", ignored: true },
    ]), { status: 200 });
  };
  try {
    assert.deepEqual(await getProjects("NEXBOT_SID=abc", {
      tenantId: "tenant-a",
      projectId: "project-old",
    }), [{ id: "project-1", name: "项目一", code: "p1", projectRole: "owner" }]);
    assert.equal(capturedUrl, "http://rpaas.test/api/me/projects");
    assert.equal(capturedHeaders?.get("cookie"), "NEXBOT_SID=abc");
    assert.equal(capturedHeaders?.get("X-Tenant-Id"), "tenant-a");
    assert.equal(capturedHeaders?.get("X-Project-Id"), null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("getProjects 兼容实际服务的 data 数组包装", async () => {
  process.env.AUTH_ENABLED = "true";
  process.env.RPAAS_BASE_URL = "http://rpaas.test";
  const originalFetch = globalThis.fetch;
  const projects = [{ id: "project-1", name: "项目一", code: "p1" }];
  globalThis.fetch = async () => new Response(JSON.stringify({ code: 200, data: projects }), { status: 200 });
  try {
    assert.deepEqual(await getProjects("NEXBOT_SID=abc", { tenantId: "tenant-a", projectId: null }), projects);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("getProjects 未登录返回 401，R-PAAS 失败返回 503", async () => {
  process.env.AUTH_ENABLED = "true";
  await assert.rejects(
    () => getProjects(undefined, { tenantId: null, projectId: null }),
    (error: unknown) => error instanceof AuthError && error.status === 401,
  );
  process.env.RPAAS_BASE_URL = "http://rpaas.test";
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ code: 500, message: "failed" }), { status: 500 });
  try {
    await assert.rejects(
      () => getProjects("NEXBOT_SID=abc", { tenantId: null, projectId: null }),
      (error: unknown) => error instanceof AuthError && error.status === 503,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("introspect 缺少 Cookie 返回 401，鉴权服务异常返回 503", async () => {
  process.env.AUTH_ENABLED = "true";
  await assert.rejects(
    () => introspect(undefined, { tenantId: null, projectId: null }),
    (error: unknown) => error instanceof AuthError && error.status === 401,
  );

  process.env.RPAAS_BASE_URL = "http://rpaas.test";
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("offline");
  };
  try {
    await assert.rejects(
      () => introspect("NEXBOT_SID=abc", { tenantId: null, projectId: null }),
      (error: unknown) => error instanceof AuthError && error.status === 503,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("RPC 权限按页面控制，未知 channel 默认拒绝", () => {
  const auth = session();
  assert.doesNotThrow(() => authorizeRpc(IPC_CHANNELS.workflow.execute, auth));
  assert.throws(
    () => authorizeRpc(IPC_CHANNELS.qrMapping.listProjects, auth),
    (error: unknown) => error instanceof AuthError && error.status === 403,
  );
  assert.throws(
    () => authorizeRpc("custom:unregistered", auth),
    (error: unknown) => error instanceof AuthError && error.status === 403,
  );
  assert.doesNotThrow(() =>
    authorizeRpc(
      IPC_CHANNELS.qrMapping.listProjects,
      session({ isTenantAdmin: true }),
    ),
  );
});

test("数据作用域覆盖平台、租户和普通项目角色", () => {
  const platform = session({
    tenantId: null,
    projectId: null,
    isPlatformAdmin: true,
  });
  assert.equal(buildScopeCondition(platform).sql, "1 = 1");
  assert.deepEqual(requireWriteOwner(platform), { tenantId: null, projectId: null });

  const tenantAdmin = session({ isTenantAdmin: true, projectId: null });
  assert.equal(buildScopeCondition(tenantAdmin).sql, "tenant_id = @scopeTenantId");

  const projectUser = session();
  assert.match(buildScopeCondition(projectUser).sql, /project_id = @scopeProjectId/);
  assert.throws(
    () => requireWriteOwner(session({ projectId: null })),
    (error: unknown) => error instanceof AuthError && error.status === 409,
  );
  assert.equal(scopeIncludes(projectUser, { tenantId: "tenant-a", projectId: "project-a" }), true);
  assert.equal(scopeIncludes(projectUser, { tenantId: "tenant-a", projectId: "project-b" }), false);
});
