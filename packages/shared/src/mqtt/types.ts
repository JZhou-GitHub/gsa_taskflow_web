export type MqttMode = "mqtt";

export type MqttConnectionState = "disconnected" | "connecting" | "connected" | "error";

export interface MqttConnectionOptions {
  mode: MqttMode;
  brokerUrl?: string;
  clientId: string;
  username?: string;
  password?: string;
  connectTimeoutMs?: number;
  reconnectPeriodMs?: number;
}

export interface MqttStatus {
  mode: MqttMode;
  state: MqttConnectionState;
  brokerUrl?: string;
  clientId?: string;
  connectedAt?: string;
  lastError?: string;
  subscribedTopics?: string[];
}

/**
 * 服务端下发的远程 executor 连接配置。
 * 只暴露可公开字段，密码等凭据不返回给浏览器。
 */
export interface MqttClientConfig {
  brokerUrl: string;
  clientId: string;
  username?: string;
  /** 服务端是否已配置密码（仅用于提示，不返回明文） */
  hasPassword: boolean;
  /** 服务端是否配置了启动时自动连接 */
  autoConnect: boolean;
}

export interface PublishTaskflowYamlInput {
  topic?: string;
  yaml: string;
  applicationId?: string;
  applicationName?: string;
}

export type MqttEventType =
  | "connect"
  | "reconnect"
  | "subscribe"
  | "unsubscribe"
  | "publish"
  | "message"
  | "log"
  | "error"
  | "close"
  | "offline";

export interface MqttEvent {
  clientId: "robot" | "service";
  type: MqttEventType;
  level?: "info" | "warn" | "error";
  topic?: string;
  payload?: string;
  error?: string;
  data?: Record<string, unknown>;
  receivedAt: string;
}
