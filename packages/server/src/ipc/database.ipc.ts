import { ipcMain } from "../ipcShim";
import {
  fail,
  IPC_CHANNELS,
  ok,
  summarizeWorkflowDag,
  type CreateApplicationInput,
  type UpdateApplicationInput,
} from "@geniestudio/shared";
import { applicationRepository } from "../applicationRepository";
import { normalizeDatabaseError, type IpcDebugLog } from "./utils";

export const registerDatabaseIpcHandlers = (debugLog: IpcDebugLog): void => {
    ipcMain.handle(IPC_CHANNELS.db.addApplication, (_event, input: CreateApplicationInput) => {
      try {
        const id = applicationRepository.add(input, _event.auth);
        debugLog("应用创建请求完成", { channel: IPC_CHANNELS.db.addApplication, id, name: input.name });
        return ok(id);
      } catch (error) {
        debugLog("应用创建请求失败", { channel: IPC_CHANNELS.db.addApplication, error });
        return fail(normalizeDatabaseError(error), "VALIDATION_ERROR", error);
      }
    });
  
    ipcMain.handle(IPC_CHANNELS.db.listApplications, (_event, query = {}) => {
      try {
        const page = applicationRepository.list(query, _event.auth);
        debugLog("应用列表请求完成", {
          channel: IPC_CHANNELS.db.listApplications,
          query,
          count: page.items.length,
          total: page.total,
        });
        return ok(page);
      } catch (error) {
        debugLog("应用列表请求失败", { channel: IPC_CHANNELS.db.listApplications, error });
        return fail(normalizeDatabaseError(error), "IPC_ERROR", error);
      }
    });
  
    ipcMain.handle(IPC_CHANNELS.db.getApplicationById, (_event, id: string) => {
      try {
        const application = applicationRepository.getById(id, _event.auth);
        debugLog("应用详情请求完成", {
          channel: IPC_CHANNELS.db.getApplicationById,
          id,
          found: Boolean(application),
          dag: application ? summarizeWorkflowDag(application.dag) : undefined,
        });
        return application ? ok(application) : fail("应用不存在", "NOT_FOUND");
      } catch (error) {
        debugLog("应用详情请求失败", { channel: IPC_CHANNELS.db.getApplicationById, id, error });
        return fail(normalizeDatabaseError(error), "IPC_ERROR", error);
      }
    });
  
    ipcMain.handle(IPC_CHANNELS.db.updateApplication, (_event, input: UpdateApplicationInput) => {
      try {
        applicationRepository.update(input, _event.auth);
        debugLog("应用更新请求完成", {
          channel: IPC_CHANNELS.db.updateApplication,
          id: input.id,
          hasDag: Boolean(input.dag),
          dag: input.dag ? summarizeWorkflowDag(input.dag) : undefined,
          yamlBytes: input.taskflowYaml ? Buffer.byteLength(input.taskflowYaml, "utf8") : undefined,
        });
        return ok(undefined);
      } catch (error) {
        debugLog("应用更新请求失败", { channel: IPC_CHANNELS.db.updateApplication, id: input.id, error });
        return fail(normalizeDatabaseError(error), "VALIDATION_ERROR", error);
      }
    });
  
    ipcMain.handle(IPC_CHANNELS.db.deleteApplication, (_event, id: string) => {
      try {
        applicationRepository.delete(id, _event.auth);
        debugLog("应用删除请求完成", { channel: IPC_CHANNELS.db.deleteApplication, id });
        return ok(undefined);
      } catch (error) {
        debugLog("应用删除请求失败", { channel: IPC_CHANNELS.db.deleteApplication, id, error });
        return fail(normalizeDatabaseError(error), "NOT_FOUND", error);
      }
    });
  
};
