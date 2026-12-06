import type { DesktopInfo } from "@geniestudio/shared";
import { defineStore } from "pinia";
import { translateText } from "@/i18n";

interface RuntimeState {
  desktopInfo: DesktopInfo | null;
  loading: boolean;
  error: string | null;
}

export const useRuntimeStore = defineStore("runtime", {
  state: (): RuntimeState => ({
    desktopInfo: null,
    loading: false,
    error: null,
  }),
  actions: {
    async loadDesktopInfo() {
      if (!window.desktopApi) {
        this.error = translateText("当前环境未检测到桌面 preload API");
        return;
      }

      this.loading = true;
      this.error = null;

      const result = await window.desktopApi.getInfo();
      if (result.ok) {
        this.desktopInfo = result.data;
      } else {
        this.error = translateText(result.error.message);
      }

      this.loading = false;
    },
  },
});
