import { defineConfig } from "vitest/config";
import workerContractsConfig from "./runner-vitest.config";

export default defineConfig({
  ...workerContractsConfig,
  test: {
    ...workerContractsConfig.test,
    include: ["src/tests/integration/worker-contracts/api-gif-smoke.ts"],
  },
});
