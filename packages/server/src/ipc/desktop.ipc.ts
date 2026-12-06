import {
  type AppLanguage,
  fail,
  IPC_CHANNELS,
  ok,
  type DesktopInfo,
  type SelectedTaskflowYamlFile,
} from "@geniestudio/shared";
import {
  normalizeApplicationLanguage,
  setApplicationLanguage,
} from "../applicationMenu";
import { ipcMain } from "../ipcShim";
import type { IpcDebugLog } from "./utils";

export const registerDesktopIpcHandlers = (debugLog: IpcDebugLog): void => {
  ipcMain.handle(IPC_CHANNELS.desktop.getInfo, () => {
    try {
      const info: DesktopInfo = {
        platform: process.platform,
        arch: process.arch,
        versions: {
          electron: "web-1.0.0",
          chrome: "browser",
          node: process.versions.node,
        },
      };

      return ok(info);
    } catch (error) {
      debugLog("读取服务运行信息失败", error);
      return fail("读取服务运行信息失败", "IPC_ERROR", error);
    }
  });

  ipcMain.handle(IPC_CHANNELS.desktop.setLanguage, (_event, language: AppLanguage) => {
    try {
      setApplicationLanguage(normalizeApplicationLanguage(language));
      return ok<void>(undefined);
    } catch (error) {
      debugLog("同步服务语言失败", error);
      return fail("同步服务语言失败", "IPC_ERROR", error);
    }
  });

  ipcMain.handle(IPC_CHANNELS.desktop.selectTaskflowYamlFile, async () => {
    // Web 环境下，文件选择由浏览器前端直接读取
    return ok<SelectedTaskflowYamlFile | null>(null);
  });
};
