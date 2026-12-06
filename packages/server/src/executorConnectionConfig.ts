import type { MqttClientConfig } from "@geniestudio/shared";

/** 未配置远程 executor 时的默认 broker 地址 */
const DEFAULT_BROKER_URL = "mqtt://127.0.0.1:1883";
const DEFAULT_CLIENT_ID = "ansrobex-studio-web";

export type ExecutorConnectionConfig = {
  /** env 表示地址来自环境变量，default 表示使用本地默认值 */
  source: "env" | "default";
  brokerUrl: string;
  clientId: string;
  username?: string;
  password?: string;
  autoConnect: boolean;
};

/**
 * 规范化 MQTT broker 地址。
 * 支持直接填写 IP、域名、`IP:端口` 或完整 `mqtt://` / `mqtts://` / `ws://` / `wss://` 地址。
 */
export const normalizeMqttBrokerUrl = (value: string): string => {
  const trimmed = value.trim();
  if (!trimmed) {
    return "";
  }
  if (/^(mqtts?|wss?):\/\//i.test(trimmed)) {
    return trimmed;
  }
  return /:\d+$/u.test(trimmed) ? `mqtt://${trimmed}` : `mqtt://${trimmed}:1883`;
};

const readBooleanFlag = (value: string | undefined): boolean => {
  const normalized = value?.trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "yes" || normalized === "on";
};

/**
 * 读取远程 executor 连接配置。
 * 使用函数而不是模块级常量，确保 dotenv 已加载后再读取 process.env。
 */
export const getExecutorConnectionConfig = (): ExecutorConnectionConfig => {
  const rawBrokerUrl =
    process.env.EXECUTOR_MQTT_BROKER_URL?.trim()
    || process.env.DEFAULT_MQTT_BROKER?.trim()
    || "";
  return {
    source: rawBrokerUrl ? "env" : "default",
    brokerUrl: normalizeMqttBrokerUrl(rawBrokerUrl) || DEFAULT_BROKER_URL,
    clientId: process.env.EXECUTOR_MQTT_CLIENT_ID?.trim() || DEFAULT_CLIENT_ID,
    username: process.env.EXECUTOR_MQTT_USERNAME?.trim() || undefined,
    password: process.env.EXECUTOR_MQTT_PASSWORD || undefined,
    autoConnect: readBooleanFlag(process.env.EXECUTOR_MQTT_AUTO_CONNECT),
  };
};

/** 供浏览器读取的公开配置，不返回密码明文 */
export const getPublicExecutorConnectionConfig = (): MqttClientConfig => {
  const config = getExecutorConnectionConfig();
  return {
    brokerUrl: config.brokerUrl,
    clientId: config.clientId,
    username: config.username,
    hasPassword: Boolean(config.password),
    autoConnect: config.autoConnect,
  };
};

/**
 * 手动连接时如果目标就是环境变量配置的 executor broker，自动补上服务端保存的凭据，
 * 避免浏览器端没有密码输入框导致需要鉴权的 broker 连接失败。
 */
export const resolveExecutorCredentials = (
  brokerUrl: string,
): { username?: string; password?: string } => {
  const config = getExecutorConnectionConfig();
  if (config.source !== "env") {
    return {};
  }
  if (normalizeMqttBrokerUrl(brokerUrl) !== config.brokerUrl) {
    return {};
  }
  return {
    username: config.username,
    password: config.password,
  };
};
