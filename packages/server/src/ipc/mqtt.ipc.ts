import { ipcMain } from "../ipcShim";
import {
  fail,
  IPC_CHANNELS,
  ok,
  type MqttConnectionOptions,
  type PublishTaskflowYamlInput,
} from "@geniestudio/shared";
import { mqttService } from "../mqttService";
import { getPublicExecutorConnectionConfig } from "../executorConnectionConfig";
import { normalizeError, type IpcDebugLog } from "./utils";

export const registerMqttIpcHandlers = (debugLog: IpcDebugLog): void => {
    ipcMain.handle(IPC_CHANNELS.mqtt.getStatus, () => {
      try {
        return ok(mqttService.getStatus());
      } catch (error) {
        debugLog("MQTT 状态读取失败", error);
        return fail(normalizeError(error, "MQTT 状态读取失败"), "MQTT_ERROR", error);
      }
    });

    ipcMain.handle(IPC_CHANNELS.mqtt.getConfig, () => {
      try {
        return ok(getPublicExecutorConnectionConfig());
      } catch (error) {
        debugLog("executor 连接配置读取失败", error);
        return fail(normalizeError(error, "executor 连接配置读取失败"), "MQTT_ERROR", error);
      }
    });
  
    ipcMain.handle(IPC_CHANNELS.mqtt.connect, async (_event, input: MqttConnectionOptions) => {
      try {
        const status = await mqttService.connect(input, _event.auth);
        debugLog("MQTT 连接请求完成", {
          channel: IPC_CHANNELS.mqtt.connect,
          mode: status.mode,
          state: status.state,
          brokerUrl: status.brokerUrl,
          clientId: status.clientId,
        });
        return ok(status);
      } catch (error) {
        debugLog("MQTT 连接请求失败", { channel: IPC_CHANNELS.mqtt.connect, error });
        return fail(normalizeError(error, "MQTT 连接失败"), "MQTT_ERROR", error);
      }
    });
  
    ipcMain.handle(IPC_CHANNELS.mqtt.disconnect, async () => {
      try {
        const status = await mqttService.disconnect();
        debugLog("MQTT 断开请求完成", {
          channel: IPC_CHANNELS.mqtt.disconnect,
          mode: status.mode,
          state: status.state,
        });
        return ok(status);
      } catch (error) {
        debugLog("MQTT 断开请求失败", { channel: IPC_CHANNELS.mqtt.disconnect, error });
        return fail(normalizeError(error, "MQTT 断开失败"), "MQTT_ERROR", error);
      }
    });
  
    ipcMain.handle(IPC_CHANNELS.mqtt.publishTaskflowYaml, async (_event, input: PublishTaskflowYamlInput) => {
      try {
        const mqttEvent = await mqttService.publishTaskflowYaml(input, _event.auth);
        debugLog("taskflow YAML 发布请求完成", {
          channel: IPC_CHANNELS.mqtt.publishTaskflowYaml,
          topic: mqttEvent.topic,
          applicationId: input.applicationId,
          applicationName: input.applicationName,
          yamlBytes: Buffer.byteLength(input.yaml, "utf8"),
        });
        return ok(mqttEvent);
      } catch (error) {
        debugLog("taskflow YAML 发布请求失败", {
          channel: IPC_CHANNELS.mqtt.publishTaskflowYaml,
          applicationId: input.applicationId,
          error,
        });
        return fail(normalizeError(error, "taskflow YAML 发布失败"), "MQTT_ERROR", error);
      }
    });
};
