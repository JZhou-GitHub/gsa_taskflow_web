# GSA Task Studio Web (前后端分离重构版)

本项目是按照《GSA 接入多本体机器人规划》中**第一阶段（Web 化）**目标重构的全新前后端分离项目。原桌面版 Electron 客户端已被重构为**独立后端服务 + 现代 Web 浏览器前端**，完整支持部署在独立内网服务器上。

---

## 1. 总体架构设计

```text
浏览器 (Web 前端: Vue 3 + Pinia + Three.js + Element Plus)
    │  HTTP (REST / RPC) + WebSocket (实时事件/相机流/任务进度)
    ▼
GSA 独立服务端 (Node.js + Express + WebSocket + better-sqlite3)
    │  MQTT (TCP: 1883)，按机器人 IP 连接
    ▼
机器人侧 (每台一套; 如智元 G2、法奥/松灵上位机等)
    ├─ MQTT broker
    ├─ 执行器 (gsa_taskflow_executor)
    └─ 机器人 SDK / GDK → 机器人本体
```

---

## 2. 目录结构

```text
gsa_web_app/
├── packages/
│   ├── client/       # 纯 Web 前端 (Vue 3 + Vite, 挂载 WebApi 门面)
│   ├── server/       # 独立后端服务 (Express + WebSocket + SQLite + MQTT)
│   └── shared/       # 共享层 (TypeScript 类型、DAG 校验、Taskflow YAML 生成器)
├── package.json      # pnpm workspace 根配置
├── pnpm-workspace.yaml
├── tsconfig.json
├── .env.example      # 环境变量配置示例
└── README.md         # 本文档
```

---

## 3. 核心改造点与特性

1. **零改动页面逻辑（门面适配器模式）**：
   - 前端通过 `packages/client/src/webApi.ts` 实现并向 `window` 注入 `dbApi`, `nodeApi`, `robotApi`, `qrMappingApi`, `pointRecordingApi`, `mqttApi`, `workflowApi`, `executionApi`, `desktopApi`。
   - 所有 Vue 画布与表单组件无缝运行，原代码逻辑保持 100% 稳定。
2. **彻底解耦 Electron**：
   - 移除了 `electron`、`electron-builder` 以及操作系统原生模块绑定依赖。
   - 导入 Taskflow YAML 改由浏览器标准 `<input type="file">` 在前端直接读取。
3. **高效双通道通信**：
   - **HTTP RPC / REST**：负责应用 CRUD、节点定义获取、任务触发、状态下发。
   - **WebSocket 流式推送**：负责 MQTT 事件总线广播、相机实时采集/预览画面的低延迟推流、工作流执行节点进度实时更新。
4. **单进程全栈部署支持**：
   - 服务端内置生产环境前端静态托管（检测到 `packages/client/dist` 即可同时对外提供 API 与 Web 页面访问）。

---

## 4. 快速上手

### 4.1 环境准备
- Node.js >= 20 (推荐 v22)
- pnpm >= 9 (推荐 v11+)

### 4.2 安装依赖
```bash
cd C:\Users\80901\DeskBox\工作项目\gsa_web_app
pnpm install
```

### 4.3 开发模式运行
在根目录下运行以下命令，将同时启动后端服务（默认端口 3000）和前端 Vite 开发服务器（端口 5174）：

> 本机 3000 端口可能被 VMware NAT（`vmnat.exe`）占用。当前项目已通过 `packages/server/.env` 将后端改为 **3001**，并通过 `packages/client/.env` 中的 `API_PROXY_TARGET` / `WS_PROXY_TARGET` 让 Vite 开发代理指向 3001。这两个变量不带 `VITE_` 前缀，不会被打进生产构建；前端仍使用相对的 `/api` 和 `/ws`，生产环境同源部署无需修改。

```bash
pnpm dev
```
前端将自动代理 `/api` 与 `/ws` 到后端服务。通过浏览器访问：`http://127.0.0.1:5174`。

也可以分开单独启动：
```bash
# 单独启动后端
pnpm dev:server

# 单独启动前端
pnpm dev:client
```

### 4.4 生产构建与独立服务器部署
在根目录下执行全量构建：
```bash
pnpm build
```
构建产物将分别输出在：
- `packages/server/dist/index.js`
- `packages/client/dist/`

启动独立服务端（会自动托管前端静态文件）：
```bash
pnpm start
# 或者直接用 node 启动:
cd packages/server
node dist/index.js
```
访问地址：`http://<服务器IP>:3000`

---

## 5. 环境变量配置 (`.env`)

在 `packages/server/` 或根目录下可创建 `.env` 文件定制运行参数：

```env
# 服务端监听端口与主机
PORT=3000
HOST=0.0.0.0

# 数据与数据库文件存储路径 (默认在 packages/server/data/app.db)
DATA_DIR=./data

# 跨域设置 (内网环境下可设为 *)
CORS_ORIGIN=*

# 远程 executor MQTT 连接（二维码建图 / 点位录制 / 二维码定位共用）
# 支持 IP、IP:端口 或完整 mqtt:// / mqtts:// 地址
EXECUTOR_MQTT_BROKER_URL=mqtt://127.0.0.1:1883
EXECUTOR_MQTT_CLIENT_ID=ansrobex-studio-web
# EXECUTOR_MQTT_USERNAME=
# EXECUTOR_MQTT_PASSWORD=
# 1 = 服务端启动时自动连接上面的 broker（远程 executor 固定部署时建议开启）
EXECUTOR_MQTT_AUTO_CONNECT=0

# 前端构建或开发时指向的服务端地址 (可选)
VITE_API_BASE_URL=http://127.0.0.1:3000
VITE_WS_URL=ws://127.0.0.1:3000/ws
```

### 5.1 远程 executor 部署说明

二维码建图、点位录制、工作流中的「二维码定位」节点都通过 MQTT 访问 executor。把 executor 部署在独立机器时：

1. 在 `.env` 中把 `EXECUTOR_MQTT_BROKER_URL` 指向该机器的 broker（如 `mqtt://192.168.1.20:1883`），需要鉴权时配置 `EXECUTOR_MQTT_USERNAME` / `EXECUTOR_MQTT_PASSWORD`。
2. 设置 `EXECUTOR_MQTT_AUTO_CONNECT=1`，服务端启动后会自动建立连接，浏览器打开页面即可直接使用二维码功能。
3. 也可以在页面里手动连接：二维码建图页、点位录制页、工作流「联调」面板均支持填写 `IP:端口` 或完整 `mqtt://` 地址，最近一次成功连接的地址会保存在浏览器本地。
4. 工作流二维码定位节点在读取项目列表前会自动确保 MQTT 已连接；如果没有配置地址且从未手动连接过，会提示先在二维码建图页或联调面板连接。

---

## 6. 独立 Linux 服务器部署示例 (Systemd)

在独立 Ubuntu / Debian 服务器上，可以将其注册为系统守护服务：

```ini
[Unit]
Description=GSA Task Studio Web Server
After=network.target

[Service]
Type=simple
User=root
WorkingDirectory=/opt/gsa_web_app/packages/server
ExecStart=/usr/bin/node dist/index.js
Restart=always
RestartSec=5
Environment=PORT=3000
Environment=HOST=0.0.0.0
Environment=DATA_DIR=/var/lib/gsa_server/data

[Install]
WantedBy=multi-user.target
```

---

## 6. R-PAAS 统一鉴权与编排中心接入

本项目已接入 R-PAAS 统一身份体系，不提供本地账号密码登录页，也不维护本地用户表。

### 6.1 核心行为

- 会话 Cookie：`NEXBOT_SID`；GSA Server 通过 `/api/auth/introspect` 校验每个 HTTP/WS RPC 请求。
- 菜单权限：`gsa.application.list`、`gsa.scene.list`、`gsa.qrcode.build`、`gsa.point.record`，详见 `docs/rpaas-permissions.md`。
- 组织上下文：读取 localStorage `curOrg`，兼容 `tenentId`/`tenantId`，通过 `X-Tenant-Id`、`X-Project-Id` 转发给 R-PAAS。
- 未登录统一跳转 `VITE_RPAAS_LOGIN_URL`；登录后回到门户首页（`VITE_RPAAS_REDIRECT_PATH`，默认 `/dashboard`），再从编排中心菜单进入 GSA。退出通过 BFF 调用 R-PAAS logout，并同步所有页签。
- 应用、执行记录、节点结果、执行事件按 introspect 返回的 tenantId/projectId 隔离；旧数据保持未归属，仅平台管理员可见。
- 建图和点位项目在 Web Server 侧使用租户/项目命名空间，executor 无需修改。

### 6.2 主要配置

`packages/server/.env`：

- `AUTH_ENABLED=true`
- `RPAAS_BASE_URL=http://10.10.185.13:28082`
- `AUTH_COOKIE_NAME=NEXBOT_SID`
- `RPAAS_INTROSPECT_PATH=/api/auth/introspect`
- `RPAAS_PERMISSIONS_PATH=/api/me/permissions`
- `RPAAS_LOGOUT_PATH=/api/auth/logout`
- `GSA_API_PREFIX`、`GSA_WS_PATH`、`GSA_BASE_PATH`

`packages/client/.env`：

- `VITE_RPAAS_LOGIN_URL`：R-PAAS 编排中心登录页地址，生产默认 `/orchestration/login`，测试环境为 `http://10.10.185.13:18088/orchestration/login`。
- `VITE_RPAAS_RETURN_PARAM`：回跳参数名，默认 `redirect`。
- `VITE_RPAAS_REDIRECT_PATH`：登录成功后的门户内回跳路径，默认 `/dashboard`。
- `GSA_BASE_PATH`：本地开发为 `/`，生产为 `/orchestration/gsa/`。

生产前缀：

```text
前端：/orchestration/gsa/
API： /orchestration/gsa/api
WS：  /orchestration/gsa/ws
```

Nginx 配置示例见 `deploy/nginx/gsa.conf.example`。Vite base、Express API prefix、WS path 和 Nginx location 必须一致。

### 6.3 本地联调注意事项

R-PAAS 的 `NEXBOT_SID` 是不设 Domain 的 host-only Cookie。若浏览器在 `10.10.185.13` 登录，却直接通过 `127.0.0.1:5174` 打开 GSA，Cookie 不会跨主机发送。因此鉴权联调应通过统一域名/Nginx 入口访问，确保 GSA 页面与 R-PAAS 登录页处于同一站点上下文。

仅在明确的本地开发场景可将 `AUTH_ENABLED=false`，此时使用本地开发会话并允许查看未归属旧数据；线上必须保持 `AUTH_ENABLED=true`。

### 6.4 组织与权限异常

- `curOrg` 失效时，前端会清理组织请求头并重试一次会话校验。
- 当前规范未提供项目列表接口；如果 R-PAAS 未选择项目，业务请求返回 `PROJECT_CONTEXT_REQUIRED`，请回门户选择项目。
- 无页面权限时，直接 URL 进入 `/forbidden`；无 RPC 权限时服务端返回 403；会话失效统一返回 401 并回跳登录页。


——————————————————————————————————————————————————————————————————————————————————————————————————————————————————————————————————————
四、 如何运行与部署新项目

进入新项目目录：

bash
cd "C:\Users\80901\DeskBox\工作项目\gsa_web_app"
1. 开发模式运行（前端 + 后端热重载）
bash
pnpm dev
后端服务运行在：http://127.0.0.1:3000
前端 Vite 开发服务器运行在：http://127.0.0.1:5174（已配置向后端的 /api 和 /ws 自动反向代理）
2. 生产环境构建与启动（适合部署在独立服务器）
bash
# 全量构建
pnpm build
# 启动服务端 (自动托管 client/dist 网页)
pnpm start

启动后直接在浏览器中访问：http://<服务器IP>:3000 即可使用全部功能。

3. Linux 独立服务器部署配置示例 (Systemd)

如需将后端部署在独立的内网 Ubuntu / CentOS 服务器上，可创建系统服务 /etc/systemd/system/gsa-server.service：

ini
[Unit]
Description=GSA Task Studio Web Server
After=network.target
[Service]
Type=simple
User=root
WorkingDirectory=/opt/gsa_web_app/packages/server
ExecStart=/usr/bin/node dist/index.js
Restart=always
RestartSec=5
Environment=PORT=3000
Environment=HOST=0.0.0.0
Environment=DATA_DIR=/var/lib/gsa_server/data
[Install]
WantedBy=multi-user.target