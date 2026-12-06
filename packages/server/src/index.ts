import http from "node:http";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import express, { Router, type Request, type Response } from "express";
import cors from "cors";
import dotenv from "dotenv";
import { WebSocketServer, WebSocket } from "ws";
import {
  IPC_CHANNELS,
  fail,
  type OrgContext,
  type RpaasAuthSession,
} from "@geniestudio/shared";
import { getDatabase } from "./applicationRepository";
import { rpcRegistry } from "./rpcRegistry";
import { registerAllHandlers } from "./ipc/index";
import { setGlobalEventSink } from "./eventBroadcaster";
import { mqttService } from "./mqttService";
import { qrMappingCaptureService } from "./qrMappingCaptureService";
import { pointRecordingPreviewService } from "./pointRecordingPreviewService";
import { getExecutorConnectionConfig } from "./executorConnectionConfig";
import {
  AuthError,
  getPermissions,
  getProjects,
  introspect,
  isAuthEnabled,
  logoutRpaas,
  readOrgHeaders,
  readOrgQuery,
} from "./auth/rpaasAuthService";
import { getAuth, requireAuth, sendAuthError } from "./auth/httpAuth";
import { scopeIncludes } from "./auth/scope";

// 加载环境变量
dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || "0.0.0.0";

const normalizeMountPath = (value: string | undefined, fallback: string): string => {
  let normalized = (value || fallback).trim();
  if (!normalized.startsWith("/")) {
    normalized = `/${normalized}`;
  }
  return normalized.length > 1 ? normalized.replace(/\/+$/, "") : normalized;
};

const API_PREFIX = normalizeMountPath(process.env.GSA_API_PREFIX, "/api");
const WS_PATH = normalizeMountPath(process.env.GSA_WS_PATH, "/ws");
const BASE_PATH = normalizeMountPath(process.env.GSA_BASE_PATH, "/");
const allowedOrigins = new Set(
  (process.env.CORS_ORIGIN || "http://127.0.0.1:5174,http://localhost:5174")
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item && item !== "*"),
);

// 1. 初始化数据库与表结构
console.log("[Server] 正在初始化 SQLite 数据库...");
getDatabase();
console.log("[Server] 数据库初始化完成。");

// 2. 注册所有业务处理器 (原 IPC Handlers)
registerAllHandlers();

// 2.1 远程 executor 自动连接（由 EXECUTOR_MQTT_AUTO_CONNECT 控制）
const autoConnectRemoteExecutor = async (): Promise<void> => {
  const config = getExecutorConnectionConfig();
  if (!config.autoConnect) {
    return;
  }
  console.log(`[Server] 正在自动连接 executor MQTT: ${config.brokerUrl}`);
  try {
    const status = await mqttService.connect({
      mode: "mqtt",
      brokerUrl: config.brokerUrl,
      clientId: config.clientId,
    });
    console.log(`[Server] executor MQTT 自动连接成功: ${status.brokerUrl}`);
  } catch (error) {
    console.warn(
      `[Server] executor MQTT 自动连接失败: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
};

void autoConnectRemoteExecutor();

// 3. 创建 Express 应用与 HTTP Server
const app = express();
app.set("trust proxy", 1);
const server = http.createServer(app);

// 中间件配置：允许显式白名单及当前部署的同源请求，避免 module script 的 crossorigin 被误拦截。
app.use(
  cors((req, callback) => {
    const origin = req.headers.origin;
    const requestOrigin = `${req.protocol}://${req.get("host")}`;
    callback(null, {
      origin: origin && (allowedOrigins.has(origin) || origin === requestOrigin)
        ? origin
        : false,
      credentials: true,
    });
  }),
);
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ limit: "50mb", extended: true }));

console.log(`[Server] R-PAAS 鉴权: ${isAuthEnabled() ? "已启用" : "已关闭（仅限本地开发）"}`);
console.log(`[Server] 路径前缀: base=${BASE_PATH}, api=${API_PREFIX}, ws=${WS_PATH}`);

// 4. WebSocket 服务初始化 (用于实时推送 MQTT 事件、相机帧、执行进度)
interface AuthenticatedWebSocket extends WebSocket {
  authSession?: RpaasAuthSession;
  authCookieHeader?: string;
  authOrg?: OrgContext;
  authReviewTimer?: NodeJS.Timeout;
}

const wss = new WebSocketServer({ server, path: WS_PATH });
const connectedClients = new Set<AuthenticatedWebSocket>();

const authenticateWebSocket = (req: { headers: { cookie?: string }; url?: string }) =>
  introspect(req.headers.cookie, readOrgQuery(req.url));

const closeWsForAuthError = (ws: AuthenticatedWebSocket, error: unknown): void => {
  const status = error instanceof AuthError ? error.status : 503;
  const code = status === 401 ? 4401 : 4403;
  ws.close(code, error instanceof Error ? error.message.slice(0, 120) : "鉴权失败");
};

wss.on("connection", async (ws: AuthenticatedWebSocket, req) => {
  try {
    ws.authSession = await authenticateWebSocket(req);
    ws.authCookieHeader = req.headers.cookie;
    ws.authOrg = readOrgQuery(req.url);
  } catch (error) {
    closeWsForAuthError(ws, error);
    return;
  }

  connectedClients.add(ws);
  const clientIp = req.socket.remoteAddress;
  console.log(`[WebSocket] 客户端已连接 (${clientIp})，当前在线连接数: ${connectedClients.size}`);

  // 向新连接的客户端推送就绪事件和当前的 MQTT 状态
  try {
    ws.send(
      JSON.stringify({
        channel: "system:ready",
        payload: {
          serverTime: Date.now(),
          mqttStatus: mqttService.getStatus(),
        },
      }),
    );
  } catch (err) {
    console.error("[WebSocket] 推送初始状态失败:", err);
  }

  const reviewSession = async (): Promise<void> => {
    try {
      ws.authSession = await introspect(ws.authCookieHeader, ws.authOrg ?? { tenantId: null, projectId: null });
    } catch (error) {
      closeWsForAuthError(ws, error);
    }
  };
  ws.authReviewTimer = setInterval(() => void reviewSession(), 30000);
  ws.authReviewTimer.unref();

  ws.on("message", async (data) => {
    try {
      const msg = JSON.parse(data.toString());
      if (msg.type === "ping") {
        ws.send(JSON.stringify({ type: "pong", timestamp: Date.now() }));
        return;
      }

      // 支持通过 WebSocket 发起 RPC 请求: { id: string, channel: string, payload?: any }
      if (msg.id && msg.channel) {
        try {
          ws.authSession = await introspect(
            ws.authCookieHeader,
            ws.authOrg ?? { tenantId: null, projectId: null },
          );
          const result = await rpcRegistry.execute(msg.channel, msg.payload, ws.authSession);
          ws.send(JSON.stringify({ id: msg.id, channel: msg.channel, result }));
        } catch (error) {
          if (error instanceof AuthError) {
            closeWsForAuthError(ws, error);
            return;
          }
          ws.send(
            JSON.stringify({
              id: msg.id,
              channel: msg.channel,
              result: fail(error instanceof Error ? error.message : "RPC 执行失败", "IPC_ERROR"),
            }),
          );
        }
      }
    } catch (err) {
      console.error("[WebSocket] 解析消息失败:", err);
    }
  });

  ws.on("close", () => {
    if (ws.authReviewTimer) {
      clearInterval(ws.authReviewTimer);
    }
    connectedClients.delete(ws);
    console.log(`[WebSocket] 客户端断开连接，当前在线连接数: ${connectedClients.size}`);
  });

  ws.on("error", (err) => {
    console.error(`[WebSocket] 客户端连接异常:`, err);
    if (ws.authReviewTimer) {
      clearInterval(ws.authReviewTimer);
    }
    connectedClients.delete(ws);
  });
});

// 绑定全局事件广播器到 WebSocket Clients
setGlobalEventSink((channel, payload, scope) => {
  if (connectedClients.size === 0) return;
  const message = JSON.stringify({ channel, payload, timestamp: Date.now() });
  for (const client of connectedClients) {
    if (client.readyState !== WebSocket.OPEN || !client.authSession) {
      continue;
    }
    const allowed = scope === undefined
      ? client.authSession.isPlatformAdmin
      : scopeIncludes(client.authSession, scope);
    if (!allowed) {
      continue;
    }
    try {
      client.send(message);
    } catch (err) {
      console.error(`[WebSocket] 广播到客户端失败 (channel: ${channel}):`, err);
    }
  }
});

// 监听 MQTT 状态变化，掉线/断开时自动回收会话
pointRecordingPreviewService.observeConnection();
qrMappingCaptureService.observeConnection();

// 5. REST & RPC API 路由

// 健康检查
app.get("/health", (_req: Request, res: Response) => {
  res.json({
    status: "ok",
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
    mqtt: mqttService.getStatus().state,
    authEnabled: isAuthEnabled(),
  });
});

const api = Router();

// R-PAAS BFF：浏览器不直接访问 introspect。
api.get("/auth/session", async (req: Request, res: Response) => {
  try {
    const session = await introspect(req.headers.cookie, readOrgHeaders(req.headers));
    res.json({ code: 200, message: "ok", data: session });
  } catch (error) {
    sendAuthError(res, error);
  }
});

api.get("/auth/permissions", requireAuth, async (req: Request, res: Response) => {
  try {
    const result = await getPermissions(req.headers.cookie, readOrgHeaders(req.headers));
    res.json(result);
  } catch (error) {
    sendAuthError(res, error);
  }
});

api.get("/auth/projects", requireAuth, async (req: Request, res: Response) => {
  try {
    const result = await getProjects(req.headers.cookie, {
      tenantId: getAuth(res).tenantId,
      projectId: null,
    });
    res.json(result);
  } catch (error) {
    sendAuthError(res, error);
  }
});

api.post("/auth/logout", async (req: Request, res: Response) => {
  await logoutRpaas(req.headers.cookie);
  res.json({ code: 200, message: "ok", data: null });
});

// 除上述会话/健康接口外，所有业务接口都需要有效会话。
api.use(requireAuth);

const executeApiRpc = async (
  res: Response,
  channel: string,
  payload?: unknown,
): Promise<void> => {
  try {
    const result = await rpcRegistry.execute(channel, payload, getAuth(res));
    res.json(result);
  } catch (error) {
    if (error instanceof AuthError) {
      sendAuthError(res, error);
      return;
    }
    res.status(500).json(
      fail(error instanceof Error ? error.message : "内部服务器错误", "IPC_ERROR"),
    );
  }
};

// 核心通用 RPC 入口: 前端各 API 模块通过该端点直接调用所有后端能力
api.post("/rpc", async (req: Request, res: Response) => {
  const { channel, payload } = req.body;
  if (!channel || typeof channel !== "string") {
    res.status(400).json(fail("缺少或非法的 channel 参数", "VALIDATION_ERROR"));
    return;
  }
  await executeApiRpc(res, channel, payload);
});

// 快捷 RESTful 路由映射 (支持第三方或自动化测试调用)
api.get("/applications", async (req: Request, res: Response) => {
  await executeApiRpc(res, IPC_CHANNELS.db.listApplications, req.query);
});

api.post("/applications", async (req: Request, res: Response) => {
  await executeApiRpc(res, IPC_CHANNELS.db.addApplication, req.body);
});

api.get("/applications/:id", async (req: Request, res: Response) => {
  await executeApiRpc(res, IPC_CHANNELS.db.getApplicationById, req.params.id);
});

api.put("/applications/:id", async (req: Request, res: Response) => {
  await executeApiRpc(res, IPC_CHANNELS.db.updateApplication, {
    ...req.body,
    id: req.params.id,
  });
});

api.delete("/applications/:id", async (req: Request, res: Response) => {
  await executeApiRpc(res, IPC_CHANNELS.db.deleteApplication, req.params.id);
});

api.get("/node-definitions", async (_req: Request, res: Response) => {
  await executeApiRpc(res, IPC_CHANNELS.nodeDefinitions.list);
});

api.get("/executions", async (req: Request, res: Response) => {
  await executeApiRpc(res, IPC_CHANNELS.execution.list, req.query);
});

api.get("/executions/:id", async (req: Request, res: Response) => {
  await executeApiRpc(res, IPC_CHANNELS.execution.get, req.params.id);
});

api.get("/executions/:id/nodes", async (req: Request, res: Response) => {
  await executeApiRpc(res, IPC_CHANNELS.execution.getNodeResults, req.params.id);
});

api.post("/workflow/execute", async (req: Request, res: Response) => {
  await executeApiRpc(res, IPC_CHANNELS.workflow.execute, req.body);
});

api.post("/workflow/stop", async (req: Request, res: Response) => {
  await executeApiRpc(res, IPC_CHANNELS.workflow.stop, req.body);
});

api.get("/mqtt/status", async (_req: Request, res: Response) => {
  await executeApiRpc(res, IPC_CHANNELS.mqtt.getStatus);
});

api.post("/mqtt/connect", async (req: Request, res: Response) => {
  await executeApiRpc(res, IPC_CHANNELS.mqtt.connect, req.body);
});

api.post("/mqtt/disconnect", async (_req: Request, res: Response) => {
  await executeApiRpc(res, IPC_CHANNELS.mqtt.disconnect);
});

app.use(API_PREFIX, api);

// 6. 静态资源托管：如果前端已构建打包，服务端直接托管前端静态文件
const clientDistPath = path.resolve(__dirname, "../../client/dist");
if (fs.existsSync(clientDistPath)) {
  console.log(`[Server] 检测到前端静态目录: ${clientDistPath}，已开启静态托管。`);
  const sendIndex = (_req: Request, res: Response) => {
    res.sendFile(path.join(clientDistPath, "index.html"));
  };

  if (BASE_PATH === "/") {
    app.use(express.static(clientDistPath));
    app.get("*", (req: Request, res: Response, next) => {
      if (req.path.startsWith(API_PREFIX) || req.path.startsWith(WS_PATH)) {
        next();
        return;
      }
      sendIndex(req, res);
    });
  } else {
    app.use(BASE_PATH, express.static(clientDistPath));
    app.get(BASE_PATH, sendIndex);
    app.get(`${BASE_PATH}/*`, (req: Request, res: Response, next) => {
      if (req.path.startsWith(API_PREFIX) || req.path.startsWith(WS_PATH)) {
        next();
        return;
      }
      sendIndex(req, res);
    });
  }
}

// 7. 优雅停机处理
let shuttingDown = false;
const gracefulShutdown = async (signal: string) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[Server] 收到 ${signal} 信号，正在优雅关闭...`);

  try {
    // 停止正在进行的相机采集和预览
    await Promise.allSettled([
      qrMappingCaptureService.stopActiveIfAny(),
      pointRecordingPreviewService.stopActiveIfAny(),
    ]);

    // 断开 MQTT 连接
    await mqttService.disconnect().catch(() => undefined);

    // 关闭 WebSocket 客户端连接
    for (const ws of connectedClients) {
      if (ws.authReviewTimer) {
        clearInterval(ws.authReviewTimer);
      }
      try {
        ws.close(1001, "Server shutting down");
      } catch {}
    }
    connectedClients.clear();

    // 关闭 HTTP 服务器
    server.close(() => {
      console.log("[Server] HTTP/WebSocket 服务已关闭。");
      process.exit(0);
    });
  } catch (err) {
    console.error("[Server] 关闭过程中出现异常:", err);
    process.exit(1);
  }
};

process.on("SIGINT", () => void gracefulShutdown("SIGINT"));
process.on("SIGTERM", () => void gracefulShutdown("SIGTERM"));

// 8. 启动监听
server.listen(PORT, HOST, () => {
  console.log(`====================================================`);
  console.log(`🚀 GSA Task Studio Web 服务端已成功启动!`);
  console.log(`📡 服务地址: http://${HOST === "0.0.0.0" ? "127.0.0.1" : HOST}:${PORT}`);
  console.log(`🔌 WebSocket 地址: ws://${HOST === "0.0.0.0" ? "127.0.0.1" : HOST}:${PORT}${WS_PATH}`);
  console.log(`📦 数据存储目录: ${process.env.DATA_DIR || path.join(process.cwd(), "data")}`);
  console.log(`====================================================`);
});
