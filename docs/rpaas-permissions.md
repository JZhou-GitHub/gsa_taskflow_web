# GSA 接入 R-PAAS 菜单与权限点注册说明

> 用于提交给汪小龙在 R-PAAS 后台注册菜单和权限点。
>
> 应用：GSA（擎匠平台·作业编排）  
> 门户：`orchestration`  
> 前端前缀：`/orchestration/gsa/`  
> API 前缀：`/orchestration/gsa/api`  
> WebSocket：`/orchestration/gsa/ws`

## 1. 授权原则

- 本期只设置页面/菜单权限，不新增运行、停止、删除等操作级权限点。
- 用户拥有某个菜单权限后，即可使用该页面对应的全部原有功能。
- 平台管理员、公司管理员按应用内规则放行全部 GSA 菜单；项目管理员和普通用户按分配的权限点控制。
- 前端隐藏菜单只用于展示；直接 URL 和服务端 RPC/REST 都会按同一权限点真实校验。
- 数据隔离使用 R-PAAS introspect 返回的 tenantId/projectId，不使用请求头或请求体自行声明归属。

## 2. 菜单与权限点

| 一级菜单 | 二级菜单/页面 | 应用内路由 | 权限点 | 说明 |
|---|---|---|---|---|
| 应用管理 | 应用列表 | `/application` | `gsa.application.list` | 应用列表、创建、编辑、删除、执行历史 |
| 应用管理 | 作业编排 | `/workflow/:appId` | `gsa.application.list` | DAG 编排、YAML 下发、单节点调测、停止和执行进度 |
| 场景管理 | 场景管理 | `/sceneManage` | `gsa.scene.list` | 场景管理页面 |
| 二维码建图工具 | 二维码建图 | `/qrCodeMapping` | `gsa.qrcode.build` | 建图项目管理、采集、建图、删除和 PCD 预览 |
| 二维码建图工具 | 点位录制 | `/pointRecording` | `gsa.point.record` | 初始拍照点、目标点保存/删除/提交及相机预览 |

R-PAAS 中配置完整前端地址时，使用 hash 路由，例如：

- 应用列表：`/orchestration/gsa/#/application`
- 作业编排：`/orchestration/gsa/#/workflow/<应用ID>`
- 场景管理：`/orchestration/gsa/#/sceneManage`
- 二维码建图：`/orchestration/gsa/#/qrCodeMapping`
- 点位录制：`/orchestration/gsa/#/pointRecording`

## 3. 服务端权限映射

| 权限点 | RPC/REST 范围 |
|---|---|
| `gsa.application.list` | `db:*`、`workflow:*`、`execution:*`、`robot:confirm-gdk-recovery`、`mqtt:connect`、`mqtt:disconnect`、`mqtt:publish-taskflow-yaml`，以及 applications/executions/workflow 对应 REST |
| `gsa.scene.list` | 场景管理页面；当前无独立业务 RPC |
| `gsa.qrcode.build` | `qr-mapping:*` 全部建图与采集接口 |
| `gsa.point.record` | `point-recording:*` 全部点位与预览接口 |

以下共享接口只要求有效登录，不额外限制菜单点：

- `desktop:get-info`、`desktop:set-language`
- `node-definitions:list`
- `robot:get-current-pose`、`robot:get-gdk-recovery-state`、`robot:get-robot-identity`、`robot:capture-camera-frame`、`robot:get-camera-calibration`、`robot:get-high-precision-maps`
- `mqtt:get-status`、`mqtt:get-config`

未注册或未映射的 RPC channel 默认拒绝，不允许通过自定义 channel 绕过权限。

## 4. 会话与组织上下文

- 登录 Cookie：`NEXBOT_SID`。
- 会话校验：GSA Server 转发 `GET /api/auth/introspect`，前端不直接调用。
- 菜单权限：GSA Server 转发 `GET /api/me/permissions?portal=orchestration`。
- 当前组织：localStorage `curOrg`，兼容 `tenentId` 和 `tenantId` 两种字段名，请求头使用 `X-Tenant-Id`、`X-Project-Id`。
- 未登录：统一跳转 R-PAAS 编排中心登录页，登录成功后回到门户首页（默认 `/dashboard`），再从编排中心菜单进入 GSA；不提供 GSA 独立登录页。
- 退出：GSA Server 转发 `/api/auth/logout`，页签间通过 localStorage 事件同步退出；组织切换通过 `curOrg` 事件刷新页面。

## 5. 角色验收建议

| 角色 | 预期菜单 | 数据范围 |
|---|---|---|
| 平台管理员 | 全部 | 全部及未归属旧数据，主要用于迁移和运维 |
| 公司管理员 | 全部 | 本租户项目；选择项目时按项目过滤，未选项目时为本租户范围 |
| 项目管理员 | 按分配权限点 | 当前 tenantId + projectId |
| 普通用户 | 按分配权限点 | 当前 tenantId + projectId |

未选择项目的普通业务请求会返回 `PROJECT_CONTEXT_REQUIRED`，用户需回 R-PAAS 门户选择项目。
