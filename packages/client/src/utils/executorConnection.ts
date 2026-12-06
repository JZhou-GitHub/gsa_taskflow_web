import type { MqttClientConfig, MqttStatus } from "@geniestudio/shared";

/** 未配置远程 executor 时的默认 broker 地址 */
export const DEFAULT_EXECUTOR_BROKER_URL = "mqtt://127.0.0.1:1883";
const EXECUTOR_BROKER_STORAGE_KEY = "gsa_executor_mqtt_broker_url";
const CONNECT_TIMEOUT_MS = 15_000;

export type ExecutorBrokerSource = "stored" | "server" | "default";

type MqttApi = NonNullable<Window["mqttApi"]>;

/**
 * 规范化 MQTT broker 地址。
 * 支持直接填写 IP、域名、`IP:端口` 或完整 `mqtt://` / `mqtts://` / `ws://` / `wss://` 地址。
 */
export const normalizeExecutorBrokerUrl = (value: string): string => {
  const trimmed = value.trim();
  if (!trimmed) {
    return "";
  }
  if (/^(mqtts?|wss?):\/\//i.test(trimmed)) {
    return trimmed;
  }
  return /:\d+$/u.test(trimmed) ? `mqtt://${trimmed}` : `mqtt://${trimmed}:1883`;
};

/** 读取浏览器上次成功连接的 executor 地址 */
export const readStoredExecutorBrokerUrl = (): string => {
  try {
    return normalizeExecutorBrokerUrl(window.localStorage.getItem(EXECUTOR_BROKER_STORAGE_KEY) ?? "");
  } catch {
    return "";
  }
};

/** 记录浏览器最近一次成功连接的 executor 地址 */
export const storeExecutorBrokerUrl = (value: string): void => {
  const normalized = normalizeExecutorBrokerUrl(value);
  if (!normalized) {
    return;
  }
  try {
    window.localStorage.setItem(EXECUTOR_BROKER_STORAGE_KEY, normalized);
  } catch {
    return;
  }
};

/**
 * 解析本次应连接的 executor 地址。
 * 优先级：服务端显式配置 > 浏览器最近使用 > 本地默认值。
 * 服务端只返回本地默认地址时视为未配置，避免误判成“已配置远程 executor”。
 */
export const resolveExecutorBrokerUrl = (
  serverBrokerUrl?: string,
): { brokerUrl: string; source: ExecutorBrokerSource } => {
  const server = normalizeExecutorBrokerUrl(serverBrokerUrl ?? "");
  if (server && server !== DEFAULT_EXECUTOR_BROKER_URL) {
    return { brokerUrl: server, source: "server" };
  }
  const stored = readStoredExecutorBrokerUrl();
  if (stored) {
    return { brokerUrl: stored, source: "stored" };
  }
  return { brokerUrl: server || DEFAULT_EXECUTOR_BROKER_URL, source: "default" };
};

/** 读取服务端下发的 executor 连接配置（服务端不可用时返回 null） */
export const readExecutorServerConfig = async (): Promise<MqttClientConfig | null> => {
  const api = window.mqttApi;
  if (!api) {
    return null;
  }
  try {
    const result = await api.getConfig();
    return result.ok ? result.data : null;
  } catch {
    return null;
  }
};

let pendingConnect: Promise<MqttStatus> | null = null;

/**
 * 确保与 executor 的 MQTT 连接可用；未连接时按已保存地址或服务端配置自动连接。
 * 并发调用会复用同一个连接 Promise，避免多个配置面板重复建连。
 */
export const ensureExecutorMqttConnected = async (
  options: { clientId?: string; allowDefault?: boolean } = {},
): Promise<MqttStatus> => {
  const api = window.mqttApi;
  if (!api) {
    throw new Error("未检测到 mqttApi，请确认服务端已正常启动并连接");
  }

  const statusResult = await api.getStatus();
  if (statusResult.ok && statusResult.data.state === "connected") {
    return statusResult.data;
  }

  if (!pendingConnect) {
    pendingConnect = connectWithResolvedBroker(api, options).finally(() => {
      pendingConnect = null;
    });
  }
  return pendingConnect;
};

const connectWithResolvedBroker = async (
  api: MqttApi,
  options: { clientId?: string; allowDefault?: boolean },
): Promise<MqttStatus> => {
  const config = await readExecutorServerConfig();
  const resolved = resolveExecutorBrokerUrl(config?.brokerUrl);
  if (resolved.source === "default" && options.allowDefault === false) {
    throw new Error("尚未配置 executor 地址，请先在二维码建图页或联调面板连接 executor");
  }

  const result = await withTimeout(
    api.connect({
      mode: "mqtt",
      brokerUrl: resolved.brokerUrl,
      clientId: options.clientId ?? config?.clientId ?? "ansrobex-studio-web",
    }),
    CONNECT_TIMEOUT_MS,
    "连接 executor MQTT 超时，请确认地址与 broker 可访问",
  );
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  // 只有用户在页面里手动连接时才写入本地缓存，服务端配置变化时仍能自动跟随。
  return result.data;
};

const withTimeout = async <T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> => {
  let timer: number | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      window.clearTimeout(timer);
    }
  }
};
