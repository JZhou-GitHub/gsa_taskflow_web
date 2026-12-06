/**
 * shared 是 Renderer、Preload、Main 三端共同依赖的契约层。
 * 这里尽量只放可序列化类型和纯函数，避免引入 Electron/Node 运行时能力。
 */
export type AppErrorCode =
  | "UNKNOWN"
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "IPC_ERROR"
  | "MQTT_ERROR"
  | "GDK_ERROR"
  | "RUNNER_ERROR"
  | "EXECUTION_ERROR"
  | "ALGORITHM_ERROR"
  | "TIMEOUT_ERROR"
  | "HTTP_ERROR"
  | "NETWORK_ERROR"
  | "FILE_READ_ERROR";

export interface AppError {
  code: AppErrorCode;
  message: string;
  details?: unknown;
}

export type Result<T> =
  | {
      ok: true;
      data: T;
    }
  | {
      ok: false;
      error: AppError;
    };

// IPC handler 统一使用 Result，避免渲染层依赖异常对象的跨进程序列化细节。
export const ok = <T>(data: T): Result<T> => ({ ok: true, data });

export const fail = (
  message: string,
  code: AppErrorCode = "UNKNOWN",
  details?: unknown,
): Result<never> => ({
  ok: false,
  error: { code, message, details },
});
