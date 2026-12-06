import { builtinModules } from "node:module";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const external = [
  "better-sqlite3",
  "mqtt",
  "express",
  "ws",
  "cors",
  "dotenv",
  ...builtinModules,
  ...builtinModules.map((name) => `node:${name}`),
];

export default defineConfig({
  resolve: {
    alias: {
      "@geniestudio/shared": fileURLToPath(new URL("../shared/src/index.ts", import.meta.url)),
    },
  },
  build: {
    emptyOutDir: true,
    lib: {
      entry: "src/index.ts",
      fileName: () => "index.js",
      formats: ["es"],
    },
    outDir: "dist",
    sourcemap: true,
    target: "node22",
    rollupOptions: {
      external,
    },
  },
});

