import vue from "@vitejs/plugin-vue";
import { fileURLToPath, URL } from "node:url";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  // 代理目标使用非 VITE_ 前缀，避免开发机地址被打进生产构建。
  const serverTarget = env.API_PROXY_TARGET || env.VITE_API_BASE_URL || "http://127.0.0.1:3000";
  const wsTarget = env.WS_PROXY_TARGET || env.VITE_WS_URL || "ws://127.0.0.1:3000";
  const baseValue = env.GSA_BASE_PATH || (mode === "production" ? "/orchestration/gsa/" : "/");
  const base = baseValue.endsWith("/") ? baseValue : `${baseValue}/`;
  const apiPrefix = env.GSA_API_PREFIX || "/api";
  const wsPath = env.GSA_WS_PATH || "/ws";

  return {
    plugins: [vue()],
    base,
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
        "@geniestudio/shared": fileURLToPath(new URL("../shared/src/index.ts", import.meta.url)),
      },
    },
    server: {
      host: "0.0.0.0",
      port: 5174,
      proxy: {
        [apiPrefix]: {
          target: serverTarget,
          changeOrigin: true,
        },
        [wsPath]: {
          target: wsTarget,
          ws: true,
          changeOrigin: true,
        },
      },
    },
    build: {
      outDir: "dist",
      sourcemap: true,
    },
  };
});
