import { ElMessage } from "element-plus";
import type { Result } from "@geniestudio/shared";
import { translateText } from "@/i18n";

// 开发期调试日志：生产构建里 import.meta.env.DEV 为 false，整段会被 Vite 摇树剔除。
const debugWorkflow = import.meta.env.DEV;

// 保留原有 [工作流页面] 前缀，便于在控制台过滤本页相关日志。
export const debugLog = (message: string, details?: unknown) => {
  if (debugWorkflow) {
    console.debug(`[工作流页面] ${message}`, details ?? "");
  }
};

// preload / 主进程 IPC 没有自带超时，这里统一兜底，避免主进程卡住时前端无限等待。
export const withTimeout = async <T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string,
): Promise<T> => {
  let timeoutId: number | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = window.setTimeout(() => reject(new Error(message)), timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timeoutId !== undefined) {
      window.clearTimeout(timeoutId);
    }
  }
};

// 请求超时文案默认提示
export const IPC_TIMEOUT_HINT = "请确认服务端正常连接";

export const ipcTimeout = <T>(
  action: string,
  promise: Promise<T>,
  timeoutMs: number,
  hint: string = IPC_TIMEOUT_HINT,
): Promise<T> =>
  withTimeout(
    promise,
    timeoutMs,
    hint
      ? translateText("{action}超时，{hint}", { action: translateText(action), hint: translateText(hint) })
      : translateText("{action}超时", { action: translateText(action) }),
  );

// IPC 抛出的错误形态不确定，统一收敛成可展示并已国际化的字符串。
export const getErrorMessage = (error: unknown, fallback: string): string =>
  error instanceof Error ? translateText(error.message) : translateText(fallback);

// Result.error.message 多数来自主进程 new Error/normalizeError；展示前统一过 i18n。
export const getResultErrorMessage = <T>(result: Result<T>): string =>
  result.ok ? "" : translateText(result.error.message);

// db / mqtt / workflow 等 API 缺失提示
export const ensureApi = <T>(api: T | undefined, label: string, showError = true): T | null => {
  if (!api) {
    if (showError) {
      ElMessage.error(
        translateText("未检测到 {label}，请确认服务端已正常启动并连接", { label }),
      );
    }
    return null;
  }

  return api;
};
