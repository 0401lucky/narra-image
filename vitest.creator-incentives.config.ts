import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  envDir: false,
  test: {
    environment: "node",
    include: ["src/tests/integration/creator-incentives/*.test.ts"],
    fileParallelism: false,
    setupFiles: ["./src/tests/integration/creator-incentives/verify-disposable-db.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
  resolve: {
    alias: {
      "server-only": path.resolve(__dirname, "./src/tests/setup/server-only.ts"),
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
