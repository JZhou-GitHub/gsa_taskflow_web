import { ipcMain } from "../ipcShim";
import { fail, IPC_CHANNELS, ok, type ExecutionQuery } from "@geniestudio/shared";
import { executionRepository } from "../executionRepository";
import { normalizeError, type IpcDebugLog } from "./utils";

export const registerExecutionIpcHandlers = (debugLog: IpcDebugLog): void => {
    // ──── Execution History: 执行事实源来自本地 SQLite ────
  
    ipcMain.handle(IPC_CHANNELS.execution.list, async (_event, query: ExecutionQuery = {}) => {
      try {
        const page = executionRepository.list(query, _event.auth);
        debugLog("SQLite 执行历史查询完成", {
          channel: IPC_CHANNELS.execution.list,
          query,
          count: page.items.length,
          total: page.total,
        });
        return ok(page);
      } catch (error) {
        debugLog("执行历史查询失败", { channel: IPC_CHANNELS.execution.list, error });
        return fail(normalizeError(error, "执行历史查询失败"), "EXECUTION_ERROR", error);
      }
    });
  
    ipcMain.handle(IPC_CHANNELS.execution.get, async (_event, executionId: string) => {
      try {
        const execution = executionRepository.getById(executionId, _event.auth);
        if (!execution) {
          return fail("执行记录不存在", "NOT_FOUND");
        }
        debugLog("SQLite 执行详情查询完成", {
          channel: IPC_CHANNELS.execution.get,
          executionId,
        });
        return ok(execution);
      } catch (error) {
        debugLog("执行详情查询失败", { channel: IPC_CHANNELS.execution.get, executionId, error });
        return fail(normalizeError(error, "执行详情查询失败"), "EXECUTION_ERROR", error);
      }
    });
  
    ipcMain.handle(IPC_CHANNELS.execution.getNodeResults, async (_event, executionId: string) => {
      try {
        const nodeResults = executionRepository.getNodeResults(executionId, _event.auth);
        debugLog("SQLite 节点结果查询完成", {
          channel: IPC_CHANNELS.execution.getNodeResults,
          executionId,
          count: nodeResults.length,
        });
        return ok(nodeResults);
      } catch (error) {
        debugLog("节点结果查询失败", { channel: IPC_CHANNELS.execution.getNodeResults, executionId, error });
        return fail(normalizeError(error, "节点结果查询失败"), "EXECUTION_ERROR", error);
      }
    });
  
};
