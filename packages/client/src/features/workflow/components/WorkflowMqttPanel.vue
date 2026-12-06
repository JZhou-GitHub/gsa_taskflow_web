<script setup lang="ts">
import "@/features/workflow/styles/components/mqtt.css";
import "@/features/workflow/styles/shared.css";
import { Connection, Promotion, SwitchButton } from "@element-plus/icons-vue";
import type { MqttConnectionOptions, MqttEvent, MqttStatus } from "@geniestudio/shared";
import { useI18n } from "@/i18n";

// 联调面板：MQTT 连接、taskflow YAML 发布与事件流展示。
// mqttForm 是 reactive 对象，直接 v-model 其字段；mqttTopic 用 defineModel 双向绑定。
defineProps<{
  mqttStatus: MqttStatus;
  mqttForm: MqttConnectionOptions;
  mqttEvents: MqttEvent[];
  mqttConnected: boolean;
  mqttCanDisconnect: boolean;
  mqttStatusLabel: string;
  mqttConnecting: boolean;
  mqttDisconnecting: boolean;
  mqttPublishing: boolean;
  taskflowYamlPreview: string;
  connectMqtt: () => void;
  disconnectMqtt: () => void;
  publishTaskflowYaml: () => void;
  formatMqttEventTime: (receivedAt: string) => string;
  formatMqttEventTitle: (event: MqttEvent) => string;
  formatMqttEventDetail: (event: MqttEvent) => string;
}>();

const topic = defineModel<string>("topic", { required: true });
const { t } = useI18n();
</script>

<template>
  <div class="workflow-mqtt-panel">
    <div class="workflow-panel-title">{{ t("联调") }}</div>
    <div :class="['workflow-mqtt-status', `workflow-mqtt-status--${mqttStatus.state}`]">
      <span>{{ mqttStatusLabel }}</span>
      <small>{{ mqttStatus.clientId || "-" }}</small>
    </div>

    <el-form class="workflow-mqtt-form" label-position="top">
      <el-form-item :label="t('Broker')">
        <el-input v-model="mqttForm.brokerUrl" :disabled="mqttConnected" />
      </el-form-item>
      <el-form-item :label="t('Client ID')">
        <el-input v-model="mqttForm.clientId" :disabled="mqttConnected" />
      </el-form-item>
      <el-form-item :label="t('Topic')">
        <el-input v-model="topic" />
      </el-form-item>
    </el-form>

    <div class="workflow-mqtt-actions">
      <el-button
        v-if="!mqttCanDisconnect"
        size="small"
        type="primary"
        :icon="Connection"
        :loading="mqttConnecting"
        @click="connectMqtt"
      >
        {{ t("连接") }}
      </el-button>
      <el-button
        v-else
        size="small"
        :icon="SwitchButton"
        :loading="mqttDisconnecting"
        @click="disconnectMqtt"
      >
        {{ mqttConnected ? t("断开") : t("重置连接") }}
      </el-button>
      <el-button
        size="small"
        :icon="Promotion"
        :disabled="!mqttConnected || !taskflowYamlPreview"
        :loading="mqttPublishing"
        @click="publishTaskflowYaml"
      >
        {{ t("发布 YAML") }}
      </el-button>
    </div>

    <div class="workflow-mqtt-events">
      <div v-if="!mqttEvents.length" class="workflow-mqtt-empty">{{ t("暂无联调事件") }}</div>
      <div
        v-for="event in mqttEvents"
        :key="`${event.receivedAt}-${event.type}-${event.topic ?? ''}`"
        :class="['workflow-mqtt-event', `workflow-mqtt-event--${event.level ?? 'info'}`]"
      >
        <span>{{ formatMqttEventTime(event.receivedAt) }}</span>
        <strong>{{ formatMqttEventTitle(event) }}</strong>
        <small>{{ formatMqttEventDetail(event) }}</small>
      </div>
    </div>
  </div>
</template>
