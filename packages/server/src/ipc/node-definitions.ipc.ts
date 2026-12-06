import { ipcMain } from "../ipcShim";
import { fail, IPC_CHANNELS, ok } from "@geniestudio/shared";
import { nodeDefinitionRepository } from "../nodeDefinitionRepository";
import { normalizeError, type IpcDebugLog } from "./utils";

export const registerNodeDefinitionIpcHandlers = (debugLog: IpcDebugLog): void => {
    ipcMain.handle(IPC_CHANNELS.nodeDefinitions.list, () => {
      try {
        const definitions = nodeDefinitionRepository.list();
        debugLog("节点定义列表请求完成", {
          channel: IPC_CHANNELS.nodeDefinitions.list,
          count: definitions.length,
        });
        return ok(definitions);
      } catch (error) {
        debugLog("节点定义列表请求失败", {
          channel: IPC_CHANNELS.nodeDefinitions.list,
          error,
        });
        return fail(normalizeError(error, "节点定义列表读取失败"), "IPC_ERROR", error);
      }
    });
  
};
