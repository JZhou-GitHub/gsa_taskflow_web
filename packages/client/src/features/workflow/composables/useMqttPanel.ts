import {
  DEFAULT_TASKFLOW_INPUT_TOPIC,
  type Application,
  type MqttConnectionOptions,
  type MqttEvent,
  type MqttStatus,
} from "@geniestudio/shared";
import { ElMessage } from "element-plus";
import { computed, onMounted, onUnmounted, ref, type Ref } from "vue";
import { useI18n } from "@/i18n";
import {
  DEFAULT_EXECUTOR_BROKER_URL,
  normalizeExecutorBrokerUrl,
  readExecutorServerConfig,
  readStoredExecutorBrokerUrl,
  storeExecutorBrokerUrl,
} from "@/utils/executorConnection";
import { debugLog, ensureApi, getErrorMessage, getResultErrorMessage, ipcTimeout } from "@/utils/ipc";

type MqttPanelDeps = {
  application: Ref<Application | null>;
  taskflowYamlPreview: Ref<string>;
  createTaskflowYaml?: () => string;
};

// 联调面板：MQTT 连接、taskflow YAML 发布与事件流展示。
// 订阅与生命周期在组合式内部注册，页面只需传入应用与 YAML 预览。
export const useMqttPanel = (deps: MqttPanelDeps) => {
  const { application, taskflowYamlPreview, createTaskflowYaml } = deps;
  const { locale, t } = useI18n();

  const mqttStatus = ref<MqttStatus>({
    mode: "mqtt",
    state: "disconnected",
    brokerUrl: DEFAULT_EXECUTOR_BROKER_URL,
    clientId: "ansrobex-studio-client",
  });
  const mqttForm = ref<MqttConnectionOptions>({
    mode: "mqtt",
    brokerUrl: readStoredExecutorBrokerUrl() || DEFAULT_EXECUTOR_BROKER_URL,
    clientId: `ansrobex-studio-${Math.random().toString(16).slice(2, 8)}`,
  });
  const mqttTopic = ref(DEFAULT_TASKFLOW_INPUT_TOPIC);
  const mqttEvents = ref<MqttEvent[]>([]);
  const mqttConnecting = ref(false);
  const mqttDisconnecting = ref(false);
  const mqttPublishing = ref(false);
  let unsubscribeMqttEvent: (() => void) | null = null;

  const mqttConnected = computed(() => mqttStatus.value.state === "connected");
  const mqttCanDisconnect = computed(() => mqttStatus.value.state !== "disconnected");
  const mqttStatusLabel = computed(() => {
    const stateLabel: Record<MqttStatus["state"], string> = {
      disconnected: "未连接",
      connecting: "连接中",
      connected: "已连接",
      error: "异常",
    };

    return `MQTT ${t(stateLabel[mqttStatus.value.state])}`;
  });

  const loadMqttStatus = async () => {
    const mqttApi = ensureApi(window.mqttApi, "mqttApi", false);
    if (!mqttApi) {
      return;
    }

    try {
      const result = await ipcTimeout(t("读取 MQTT 状态"), mqttApi.getStatus(), 12000);

      if (result.ok) {
        mqttStatus.value = result.data;
        mqttForm.value = {
          ...mqttForm.value,
          mode: result.data.mode,
          // 未连接时保留用户输入或服务端默认地址，避免被状态里的默认值覆盖。
          brokerUrl: result.data.state === "connected" && result.data.brokerUrl
            ? result.data.brokerUrl
            : mqttForm.value.brokerUrl,
          clientId: result.data.clientId ?? mqttForm.value.clientId,
        };
      }
    } catch (error) {
      debugLog("MQTT 状态读取失败", error);
    }
  };

  const pushMqttEvent = (event: MqttEvent) => {
    mqttEvents.value = [event, ...mqttEvents.value].slice(0, 30);
    debugLog("收到 MQTT 事件", event);
  };

  const connectMqtt = async () => {
    const mqttApi = ensureApi(window.mqttApi, "mqttApi");
    if (!mqttApi) {
      return;
    }

    if (!mqttForm.value.clientId.trim()) {
      ElMessage.warning(t("请填写 clientId"));
      return;
    }
    const rawBrokerUrl = mqttForm.value.brokerUrl?.trim() ?? "";
    if (!rawBrokerUrl) {
      ElMessage.warning(t("请输入 Executor 地址"));
      return;
    }

    mqttConnecting.value = true;

    try {
      const brokerUrl = normalizeExecutorBrokerUrl(rawBrokerUrl);
      const result = await ipcTimeout(
        t("MQTT 连接"),
        mqttApi.connect({
          mode: mqttForm.value.mode,
          brokerUrl,
          clientId: mqttForm.value.clientId,
        }),
        12000,
      );

      if (!result.ok) {
        ElMessage.error(getResultErrorMessage(result));
        await loadMqttStatus();
        return;
      }

      mqttStatus.value = result.data;
      mqttForm.value = { ...mqttForm.value, brokerUrl };
      storeExecutorBrokerUrl(brokerUrl);
      ElMessage.success(t("MQTT {status} 成功", { status: mqttStatusLabel.value }));
    } catch (error) {
      ElMessage.error(getErrorMessage(error, t("MQTT 连接失败")));
      await loadMqttStatus();
    } finally {
      mqttConnecting.value = false;
    }
  };

  const disconnectMqtt = async () => {
    const mqttApi = ensureApi(window.mqttApi, "mqttApi");
    if (!mqttApi) {
      return;
    }

    mqttDisconnecting.value = true;
    try {
      const result = await ipcTimeout(t("MQTT 断开"), mqttApi.disconnect(), 12000);

      if (!result.ok) {
        ElMessage.error(getResultErrorMessage(result));
        return;
      }

      mqttStatus.value = result.data;
      ElMessage.success(t("MQTT 已断开"));
    } catch (error) {
      ElMessage.error(getErrorMessage(error, t("MQTT 断开失败")));
    } finally {
      mqttDisconnecting.value = false;
    }
  };

  const publishTaskflowYaml = async () => {
    const mqttApi = ensureApi(window.mqttApi, "mqttApi");
    if (!mqttApi || !application.value) {
      return;
    }

    const taskflowYaml = createTaskflowYaml ? createTaskflowYaml() : taskflowYamlPreview.value;
    if (!taskflowYaml) {
      ElMessage.warning(t("DAG 校验通过后才能发布 YAML"));
      return;
    }

    mqttPublishing.value = true;
    try {
      const result = await ipcTimeout(
        t("发布 taskflow YAML"),
        mqttApi.publishTaskflowYaml({
          topic: mqttTopic.value,
          yaml: taskflowYaml,
          applicationId: application.value.id,
          applicationName: application.value.name,
        }),
        12000,
      );

      if (!result.ok) {
        ElMessage.error(getResultErrorMessage(result));
        return;
      }

      ElMessage.success(t("taskflow YAML 已发布"));
    } catch (error) {
      ElMessage.error(getErrorMessage(error, t("发布 taskflow YAML 失败")));
    } finally {
      mqttPublishing.value = false;
    }
  };

  const formatMqttEventTime = (receivedAt: string) =>
    new Date(receivedAt).toLocaleTimeString(locale.value, { hour12: false });

  const formatMqttEventTitle = (event: MqttEvent): string => {
    const titleMap: Record<MqttEvent["type"], string> = {
      connect: "连接",
      reconnect: "重连",
      subscribe: "订阅",
      unsubscribe: "取消订阅",
      publish: "发布",
      message: "消息",
      log: "日志",
      error: "错误",
      close: "断开",
      offline: "离线",
    };

    return t(titleMap[event.type]);
  };

  const formatMqttEventDetail = (event: MqttEvent): string => {
    if (event.error) {
      return t(event.error);
    }

    const data = event.data ?? {};
    if (typeof data.message === "string") {
      return data.message;
    }

    if (event.topic) {
      return event.topic;
    }

    if (typeof data.yamlBytes === "number") {
      return `${data.yamlBytes} bytes`;
    }

    return event.clientId;
  };

  const loadExecutorBrokerDefault = async () => {
    if (readStoredExecutorBrokerUrl()) {
      return;
    }
    const config = await readExecutorServerConfig();
    if (config?.brokerUrl) {
      mqttForm.value = {
        ...mqttForm.value,
        brokerUrl: normalizeExecutorBrokerUrl(config.brokerUrl),
      };
    }
  };

  onMounted(() => {
    void loadExecutorBrokerDefault();
    void loadMqttStatus();

    const mqttApi = ensureApi(window.mqttApi, "mqttApi", false);
    if (mqttApi) {
      unsubscribeMqttEvent = mqttApi.onEvent((event) => {
        pushMqttEvent(event);
        void loadMqttStatus();
      });
    }
  });

  onUnmounted(() => {
    unsubscribeMqttEvent?.();
    unsubscribeMqttEvent = null;
  });

  return {
    mqttStatus,
    mqttForm,
    mqttTopic,
    mqttEvents,
    mqttConnecting,
    mqttDisconnecting,
    mqttPublishing,
    mqttConnected,
    mqttCanDisconnect,
    mqttStatusLabel,
    connectMqtt,
    disconnectMqtt,
    publishTaskflowYaml,
    formatMqttEventTime,
    formatMqttEventTitle,
    formatMqttEventDetail,
  };
};
