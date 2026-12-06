import { IPC_CHANNELS, type ProgressEvent, type RpaasAuthSession } from "@geniestudio/shared";
import { authEventScope, broadcastEvent } from "../eventBroadcaster";

export type IpcDebugLog = (message: string, details?: unknown) => void;

export const broadcastWorkflowProgress = (
  event: ProgressEvent,
  auth: RpaasAuthSession,
): void => {
  broadcastEvent(IPC_CHANNELS.workflow.progress, event, authEventScope(auth));
};

export const normalizeError = (error: unknown, fallback: string): string =>
  error instanceof Error ? error.message : fallback;

export const normalizeDatabaseError = (error: unknown): string => {
  if (error instanceof Error) {
    if (error.message.includes("UNIQUE")) {
      return "应用名称已存在";
    }
    return error.message;
  }

  return "数据库操作失败";
};
