/**
 * MQTT 服务——Electron 主进程中的消息网关单例。
 */

import mqtt, { type IClientOptions, type MqttClient } from "mqtt";
import {
  type MqttConnectionOptions,
  type MqttEvent,
  type MqttStatus,
  type PublishTaskflowYamlInput,
  type OrgContext,
  type RpaasAuthSession,
} from "@geniestudio/shared";
import { getTaskflowInputTopic } from "./mqttTopicConfig";
import { resolveExecutorCredentials } from "./executorConnectionConfig";

/** 事件推送到 renderer 的回调类型；undefined 表示未归属的系统事件。 */
type EventScope = OrgContext | null | undefined;
type MqttEventSink = (event: MqttEvent, scope: EventScope) => void;
/** 收到消息时通知监听器的回调类型 */
type MqttMessageListener = (event: MqttEvent) => void;
/** MQTT 连接状态变化监听器（参数为新的连接状态） */
type MqttConnectionListener = (state: MqttStatus["state"]) => void;
type MqttPublishQos = 0 | 1 | 2;
/** 发布消息的输入参数 */
type PublishMessageInput = {
  topic: string;
  payload: string;
  qos?: MqttPublishQos;
  data?: Record<string, unknown>;
};

/** 联调面板最多保留的事件条数（FIFO，超出截断） */
const MAX_EVENT_COUNT = 100;
/** 默认 MQTT Broker 地址 */
const DEFAULT_MQTT_BROKER = "mqtt://127.0.0.1:1883";
/** 默认客户端 ID，用于 broker 端标识该连接 */
const DEFAULT_CLIENT_ID = "ansrobex-studio-client";
/** 首次连接超时时间（毫秒） */
const DEFAULT_CONNECT_TIMEOUT_MS = 8000;
/** 断开后自动重连间隔（毫秒） */
const DEFAULT_RECONNECT_PERIOD_MS = 3000;

// Electron Main 进程里的 MQTT 网关。Renderer 只能通过 IPC 调这里，避免前端直接持有
// mqtt.js / Node net 能力；这样也能把所有发布、订阅和回传事件统一记录到联调面板。
class MqttService {
  /** 当前连接状态，包含 brokerUrl、clientId、subscribedTopics 等 */
  private status: MqttStatus = {
    mode: "mqtt",
    state: "disconnected",
    brokerUrl: DEFAULT_MQTT_BROKER,
    clientId: DEFAULT_CLIENT_ID,
    subscribedTopics: [],
  };

  /** mqtt.js 客户端实例（null 表示未连接） */
  private client: MqttClient | null = null;
  /** 联调事件历史（最多 MAX_EVENT_COUNT 条） */
  private readonly events: MqttEvent[] = [];
  /** 当前订阅的 topic 集合 */
  private readonly subscribedTopics = new Set<string>();
  /** 大 payload topic 不进入通用事件历史，避免相机流压垮联调面板。 */
  private readonly payloadSuppressedTopics = new Set<string>();
  /** 消息监听器集合（多播模式） */
  private readonly messageListeners = new Set<MqttMessageListener>();
  /** 连接状态变化监听器集合（用于预览/采集服务在掉线时自动回收会话） */
  private readonly connectionListeners = new Set<MqttConnectionListener>();
  /** 事件出口（推送到 renderer） */
  private eventSink: MqttEventSink | null = null;
  /** 标记是否由用户主动断开（用于区分主动断开和意外断线） */
  private manuallyDisconnecting = false;
  /** 当前 MQTT 连接的内部归属，不写入前端事件。 */
  private connectionOwner: EventScope;

  /**
   * 设置事件出口——所有事件（连接、断开、发布、订阅、消息）都通过此回调推送到 renderer。
   */
  setEventSink(eventSink: MqttEventSink): void {
    this.eventSink = eventSink;
  }

  /**
   * 注册消息监听器——返回取消注册的函数。
   * 用于 workflow.ipc.ts 监听 MQTT 消息并解析节点状态。
   */
  onMessage(listener: MqttMessageListener): () => void {
    this.messageListeners.add(listener);
    return () => this.messageListeners.delete(listener);
  }

  /**
   * 注册连接状态变化监听器——返回取消注册的函数。
   * 用于预览/采集服务在 MQTT 掉线（offline/close）时自动停止会话并清理本地状态，
   * 避免 broker 断开后机器人端仍持续取流/录帧。
   * 立即以当前状态回调一次，便于初始化时对齐。
   */
  onConnectionStateChange(listener: MqttConnectionListener): () => void {
    this.connectionListeners.add(listener);
    listener(this.status.state);
    return () => this.connectionListeners.delete(listener);
  }

  /** 广播连接状态变化给所有连接监听器（仅在状态真实变化时触发） */
  private notifyConnectionState(state: MqttStatus["state"]): void {
    for (const listener of this.connectionListeners) {
      listener(state);
    }
  }

  /** 获取当前连接状态快照 */
  getStatus(): MqttStatus {
    return {
      ...this.status,
      subscribedTopics: [...this.subscribedTopics],
    };
  }

  /** 获取联调事件历史（最近 MAX_EVENT_COUNT 条） */
  getEvents(): MqttEvent[] {
    return [...this.events];
  }

  getEventScope(): EventScope {
    return this.connectionOwner;
  }

  suppressPayloadForTopic(topic: string): void {
    const normalizedTopic = topic.trim();
    if (normalizedTopic) {
      this.payloadSuppressedTopics.add(normalizedTopic);
    }
  }

  unsuppressPayloadForTopic(topic: string): void {
    this.payloadSuppressedTopics.delete(topic.trim());
  }

  // ====================== 连接管理 ======================

  /**
   * 连接到 MQTT Broker。
   *
   * 【连接】只建立到 broker 的 MQTT 会话，不会发布 taskflow YAML，也不会触发机器人动作。
   * 如果已有连接，会先断开旧连接再建立新连接。
   *
   * @param options - 连接配置（brokerUrl、clientId、username、password 等）
   * @returns 连接后的状态快照
   * @throws 连接失败或超时时抛出错误
   */
  async connect(options: MqttConnectionOptions, auth?: RpaasAuthSession): Promise<MqttStatus> {
    const normalizedOptions = this.normalizeOptions(options);

    // 【连接】只建立到 broker 的 MQTT 会话，不会发布 taskflow YAML，也不会触发机器人动作。
    if (this.client) {
      await this.disconnect();
    }

    if (!normalizedOptions.brokerUrl) {
      throw new Error("MQTT brokerUrl 不能为空，例如 mqtt://127.0.0.1:1883");
    }

    this.manuallyDisconnecting = false;
    this.connectionOwner = auth
      ? { tenantId: auth.tenantId, projectId: auth.projectId }
      : undefined;
    this.status = {
      mode: "mqtt",
      state: "connecting",
      brokerUrl: normalizedOptions.brokerUrl,
      clientId: normalizedOptions.clientId,
      subscribedTopics: [...this.subscribedTopics],
    };

    // 手动连接远程 executor 时补齐服务端环境变量里的凭据。
    const executorCredentials = resolveExecutorCredentials(normalizedOptions.brokerUrl);

    const clientOptions: IClientOptions = {
      clientId: normalizedOptions.clientId,
      username: normalizedOptions.username ?? executorCredentials.username,
      password: normalizedOptions.password ?? executorCredentials.password,
      clean: true,
      connectTimeout: normalizedOptions.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS,
      reconnectPeriod: normalizedOptions.reconnectPeriodMs ?? DEFAULT_RECONNECT_PERIOD_MS,
    };
    let client: MqttClient | null = null;
    try {
      // mqtt 必须作为 Main 进程运行时依赖加载，不能被 Vite 打进浏览器/JSPM 版本。
      client = mqtt.connect(normalizedOptions.brokerUrl, clientOptions);
      this.client = client;
      // 绑定生命周期事件（connect/reconnect/offline/close/error/message）
      this.bindClientEvents(client);
      // 等待首次连接成功或超时
      await this.waitForInitialConnect(client, clientOptions.connectTimeout ?? DEFAULT_CONNECT_TIMEOUT_MS);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      client?.end(true);
      if (this.client === client) {
        this.client = null;
      }
      this.status = {
        ...this.status,
        state: "error",
        lastError: message,
        subscribedTopics: [...this.subscribedTopics],
      };
      this.recordEvent({
        clientId: "service",
        type: "error",
        level: "error",
        error: message,
        data: {
          brokerUrl: normalizedOptions.brokerUrl,
          clientId: normalizedOptions.clientId,
        },
      });
      throw error;
    }
    return this.getStatus();
  }

  /**
   * 断开 MQTT 连接。
   *
   * 设置 manuallyDisconnecting 标记，避免 close 事件被误判为意外断线。
   */
  async disconnect(): Promise<MqttStatus> {
    const previousStatus = this.status;
    this.manuallyDisconnecting = true;

    if (this.client) {
      const client = this.client;
      this.client = null;
      await new Promise<void>((resolve) => {
        client.end(true, {}, () => resolve());
      });
    }

    // 断开时清空订阅集合：避免换 broker 后把上一个 broker/机器人的 topic
    // 重新订阅到新连接上（状态串台）。重连恢复订阅由 connect 事件触发
    // resubscribeAll，但只针对当前会话内新订阅的 topic。
    this.subscribedTopics.clear();

    this.status = {
      mode: previousStatus.mode,
      state: "disconnected",
      brokerUrl: previousStatus.brokerUrl,
      clientId: previousStatus.clientId,
      subscribedTopics: [],
    };
    // 主动断开也要广播，让预览/采集服务回收会话（close 事件在手动断开时被跳过）。
    this.notifyConnectionState("disconnected");
    this.recordEvent({
      clientId: "service",
      type: "close",
      level: "info",
      data: {
        brokerUrl: previousStatus.brokerUrl,
        clientId: previousStatus.clientId,
      },
    });

    return this.getStatus();
  }

  // ====================== 发布（Publish） ======================

  /**
   * 向自研 taskflow topic 下发 YAML——这是真正的 taskflow 下发点。
   *
   * 只有调用 publishTaskflowYaml 才会向 `gsa/self/taskflow_yaml` 写入 YAML，
   * 触发机器人执行器开始执行。
   *
   * 事件里只记录字节数和应用信息，不把完整 YAML 放进联调事件，避免误刷屏。
   * 完整 YAML 已由调用方保存到 execution_history.taskflow_yaml。
   */
  async publishTaskflowYaml(
    input: PublishTaskflowYamlInput,
    auth?: RpaasAuthSession,
  ): Promise<MqttEvent> {
    this.assertConnected();

    const topic = input.topic?.trim() || getTaskflowInputTopic();
    const yamlBytes = Buffer.byteLength(input.yaml, "utf8");

    // 这里是真正的 taskflow 下发点：
    // 只有调用 publishTaskflowYaml 才会向自研 taskflow topic 写入 YAML。
    if (this.status.mode === "mqtt") {
      await this.publish(topic, input.yaml);
    }

    // 事件里只记录字节数和应用信息，不把完整 YAML 放进联调事件，避免误刷屏。
    // 完整 YAML 已由调用方保存到 execution_history.taskflow_yaml。
    return this.recordEvent({
      clientId: "service",
      type: "publish",
      level: "info",
      topic,
      data: {
        applicationId: input.applicationId,
        applicationName: input.applicationName,
        yamlBytes,
      },
    }, auth ? { tenantId: auth.tenantId, projectId: auth.projectId } : undefined);
  }

  /**
   * 向任意 topic 发布消息（通用发布入口）。
   * 用于调试或自定义消息下发场景。
   */
  async publishMessage(
    input: PublishMessageInput,
    auth?: RpaasAuthSession,
  ): Promise<MqttEvent> {
    this.assertConnected();

    const topic = input.topic.trim();
    if (!topic) {
      throw new Error("发布 topic 不能为空");
    }

    const qos = input.qos ?? 0;

    if (this.status.mode === "mqtt") {
      await this.publish(topic, input.payload, qos);
    }

    return this.recordEvent({
      clientId: "service",
      type: "publish",
      level: "info",
      topic,
      data: {
        qos,
        payloadBytes: Buffer.byteLength(input.payload, "utf8"),
        ...input.data,
      },
    }, auth ? { tenantId: auth.tenantId, projectId: auth.projectId } : undefined);
  }

  // ====================== 订阅（Subscribe） ======================

  /**
   * 订阅一个 MQTT 主题。
   *
   * 订阅只用于接收状态回传，例如自研 taskflow status topic；
   * 它不会向 broker 发布消息。
   */
  async subscribe(topic: string): Promise<MqttEvent> {
    const normalizedTopic = topic.trim();
    if (!normalizedTopic) {
      throw new Error("订阅 topic 不能为空");
    }

    // 订阅只用于接收状态回传，例如自研 taskflow status topic；它不会向 broker 发布消息。
    this.assertConnected();
    this.subscribedTopics.add(normalizedTopic);

    if (this.status.mode === "mqtt") {
      await new Promise<void>((resolve, reject) => {
        this.client?.subscribe(normalizedTopic, { qos: 0 }, (error) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      });
    }

    this.status = {
      ...this.status,
      subscribedTopics: [...this.subscribedTopics],
    };
    return this.recordEvent({
      clientId: "service",
      type: "subscribe",
      level: "info",
      topic: normalizedTopic,
    });
  }

  /**
   * 取消订阅一个 MQTT 主题。
   */
  async unsubscribe(topic: string): Promise<MqttEvent> {
    const normalizedTopic = topic.trim();
    if (!normalizedTopic) {
      throw new Error("取消订阅 topic 不能为空");
    }

    this.subscribedTopics.delete(normalizedTopic);

    if (this.status.mode === "mqtt" && this.client?.connected) {
      await new Promise<void>((resolve, reject) => {
        this.client?.unsubscribe(normalizedTopic, (error) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      });
    }

    this.status = {
      ...this.status,
      subscribedTopics: [...this.subscribedTopics],
    };
    return this.recordEvent({
      clientId: "service",
      type: "unsubscribe",
      level: "info",
      topic: normalizedTopic,
    });
  }

  // ====================== 客户端事件绑定 ======================

  /**
   * 绑定 mqtt.js 客户端的生命周期事件。
   *
   * 监听的事件：
   * - connect     → 状态变 connected，记录连接时间，恢复所有订阅
   * - reconnect   → 状态变 connecting（自动重连中）
   * - offline     → 状态变 disconnected
   * - close       → 非手动断开时变 disconnected
   * - error       → 记录错误信息（已连接时保持 connected 状态）
   * - message     → 解析 payload 并通知所有 messageListeners
   */
  private bindClientEvents(client: MqttClient): void {
    client.on("connect", () => {
      this.status = {
        ...this.status,
        state: "connected",
        connectedAt: new Date().toISOString(),
        lastError: undefined,
        subscribedTopics: [...this.subscribedTopics],
      };
      this.notifyConnectionState("connected");
      this.recordEvent({
        clientId: "service",
        type: "connect",
        level: "info",
        data: {
          brokerUrl: this.status.brokerUrl,
          clientId: this.status.clientId,
        },
      });
      // 连接（或重连）成功后恢复所有订阅
      void this.resubscribeAll();
    });

    client.on("reconnect", () => {
      this.status = {
        ...this.status,
        state: "connecting",
      };
      this.recordEvent({
        clientId: "service",
        type: "reconnect",
        level: "warn",
        data: {
          brokerUrl: this.status.brokerUrl,
        },
      });
    });

    client.on("offline", () => {
      this.status = {
        ...this.status,
        state: "disconnected",
      };
      this.notifyConnectionState("disconnected");
      this.recordEvent({
        clientId: "service",
        type: "offline",
        level: "warn",
        data: {
          brokerUrl: this.status.brokerUrl,
        },
      });
    });

    client.on("close", () => {
      // 主动断开时不记录 warn 事件
      if (this.manuallyDisconnecting) {
        return;
      }
      this.status = {
        ...this.status,
        state: "disconnected",
      };
      this.notifyConnectionState("disconnected");
      this.recordEvent({
        clientId: "service",
        type: "close",
        level: "warn",
        data: {
          brokerUrl: this.status.brokerUrl,
        },
      });
    });

    client.on("error", (error) => {
      // 已连接时发生错误，保持 connected 状态不变（避免状态抖动）
      this.status = {
        ...this.status,
        state: this.status.state === "connected" ? "connected" : "error",
        lastError: error.message,
      };
      this.recordEvent({
        clientId: "service",
        type: "error",
        level: "error",
        error: error.message,
        data: {
          brokerUrl: this.status.brokerUrl,
        },
      });
    });

    client.on("message", (topic, payload) => {
      const payloadText = payload.toString("utf8");
      const suppressPayload = this.payloadSuppressedTopics.has(topic);
      // 所有订阅消息先作为 raw payload 留存，再交给 workflow.ipc.ts 解析节点状态和输出。
      const event = this.recordEvent({
        clientId: "robot",
        type: "message",
        level: "info",
        topic,
        payload: suppressPayload ? undefined : payloadText,
        data: {
          payloadBytes: payload.byteLength,
          payloadSuppressed: suppressPayload,
        },
      });

      // 通知所有消息监听器（workflow.ipc.ts 会在此基础上解析任务流状态）
      const listenerEvent = suppressPayload ? { ...event, payload: payloadText } : event;
      for (const listener of this.messageListeners) {
        listener(listenerEvent);
      }
    });
  }

  // ====================== 内部辅助方法 ======================

  /**
   * 等待首次连接成功或超时。
   *
   * 使用 Promise + 竞态模式：
   * - connect 事件 → resolve
   * - error 事件   → reject
   * - 超时定时器   → reject
   * 先触发的优先，其余通过 settled 标记忽略。
   */
  private waitForInitialConnect(client: MqttClient, timeoutMs: number): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        reject(new Error(`MQTT 连接超时 (${timeoutMs}ms)`));
      }, timeoutMs);

      const cleanup = () => {
        clearTimeout(timer);
        client.off("connect", onConnect);
        client.off("error", onError);
      };

      const onConnect = () => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolve();
      };

      const onError = (error: Error) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        reject(error);
      };

      client.on("connect", onConnect);
      client.on("error", onError);
    });
  }

  /**
   * 重连后恢复所有订阅。
   *
   * mqtt.js 自动重连后，恢复之前由执行链路订阅的 status topic，
   * 避免因短时间断线导致状态回传丢失。
   */
  private async resubscribeAll(): Promise<void> {
    if (this.status.mode !== "mqtt" || !this.client?.connected || this.subscribedTopics.size === 0) {
      return;
    }

    // mqtt.js 自动重连后，恢复之前由执行链路订阅的 status topic。
    for (const topic of this.subscribedTopics) {
      try {
        await new Promise<void>((resolve, reject) => {
          this.client?.subscribe(topic, { qos: 0 }, (error) => {
            if (error) {
              reject(error);
              return;
            }
            resolve();
          });
        });
      } catch (error) {
        this.recordEvent({
          clientId: "service",
          type: "error",
          level: "error",
          topic,
          error: error instanceof Error ? error.message : "MQTT 重新订阅失败",
        });
      }
    }
  }

  /**
   * 发布消息到指定 topic（默认 QoS 0）。
   *
   * taskflow 下发默认沿用 QoS 0；控制类消息可显式提升 QoS，至少确认 broker 已接收。
   */
  private publish(topic: string, payload: string, qos: MqttPublishQos = 0): Promise<void> {
    return new Promise((resolve, reject) => {
      this.client?.publish(topic, payload, { qos }, (error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }

  /** 规范化连接参数——补齐默认值、trim 字符串字段 */
  private normalizeOptions(options: MqttConnectionOptions): MqttConnectionOptions {
    const mode = options.mode;
    const brokerUrl =
      options.brokerUrl?.trim() || DEFAULT_MQTT_BROKER;
    const clientId = options.clientId.trim() || DEFAULT_CLIENT_ID;

    return {
      mode,
      brokerUrl,
      clientId,
      username: options.username,
      password: options.password,
      connectTimeoutMs: options.connectTimeoutMs,
      reconnectPeriodMs: options.reconnectPeriodMs,
    };
  }

  /** 断言已连接——未连接时抛错，防止在断开状态下执行发布/订阅操作 */
  private assertConnected(): void {
    if (this.status.state !== "connected") {
      throw new Error("MQTT 尚未连接，请先连接 broker");
    }
  }

  /**
   * 记录一条联调事件。
   *
   * 事件存储规则：
   * - 使用 unshift 将最新事件放在数组头部
   * - 超出 MAX_EVENT_COUNT 后截断（FIFO）
   * - 同时推送到 eventSink（如果已设置）
   */
  private recordEvent(event: Omit<MqttEvent, "receivedAt">, scope?: EventScope): MqttEvent {
    const fullEvent: MqttEvent = {
      ...event,
      receivedAt: new Date().toISOString(),
    };

    this.events.unshift(fullEvent);
    this.events.splice(MAX_EVENT_COUNT);
    this.eventSink?.(fullEvent, scope === undefined ? this.connectionOwner : scope);

    return fullEvent;
  }
}

/** 全局 MQTT 服务单例 */
export const mqttService = new MqttService();
