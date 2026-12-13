import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { runCommand, TIMEOUT_EXIT_CODE } from "../lib/command-runner.mjs";
import { prepareDatabase } from "../lib/migration-runtime.mjs";
import {
  getWorkerReadyUrl,
  loadSupervisorConfig,
  main,
  waitForWorkerReady,
} from "../start-prod.mjs";

test("仅 NARRA_STANDALONE=1 启用 Next standalone 构建", async (t) => {
  const previous = process.env.NARRA_STANDALONE;
  t.after(() => {
    if (previous === undefined) delete process.env.NARRA_STANDALONE;
    else process.env.NARRA_STANDALONE = previous;
  });
  for (const flag of [undefined, "0", "1"]) {
    if (flag === undefined) delete process.env.NARRA_STANDALONE;
    else process.env.NARRA_STANDALONE = flag;
    const config = await import("../../next.config.ts?standalone=" + flag);
    assert.equal(config.default.output, flag === "1" ? "standalone" : undefined);
  }
});

for (const standalone of [true, false]) {
  test("embedded 迁移和 Worker ready 后启动 " + (standalone ? "server.js" : "next start"), async () => {
    const env = Object.freeze({ HOSTNAME: "a7f9218b02cb", PORT: "4500" });
    const server = fileURLToPath(new URL("../../server.js", import.meta.url));
    const cli = fileURLToPath(new URL("../../node_modules/next/dist/bin/next", import.meta.url));
    const events = [];
    const worker = {};
    const code = await main({
      env,
      existsSync: (file) => standalone && file === server,
      prepareDatabase: async () => {
        await Promise.resolve();
        events.push("migrate");
      },
      createSupervisor: () => ({
        start(label, executable, args, childEnv) {
          events.push(label);
          if (label === "embedded Worker") {
            assert.equal(childEnv.WORKER_RUNTIME_MODE, "embedded");
            assert.equal(childEnv.HOSTNAME, env.HOSTNAME);
            return worker;
          }
          assert.equal(executable, process.execPath);
          assert.deepEqual(args, standalone ? [server] : [cli, "start"]);
          assert.deepEqual(childEnv, standalone ? { ...env, HOSTNAME: "0.0.0.0" } : env);
        },
        finished: Promise.resolve(),
      }),
      waitForWorkerReady: async (child) => {
        assert.equal(child, worker);
        await Promise.resolve();
        events.push("ready");
      },
    });
    assert.equal(code, 0);
    assert.deepEqual(events, ["migrate", "embedded Worker", "ready", "Next.js"]);
  });
}

test("embedded Worker 未就绪时终止启动，不运行 standalone Next", async (t) => {
  const previous = process.exitCode;
  t.after(() => { process.exitCode = previous; });
  const events = [];
  const code = await main({
    env: {},
    existsSync: () => true,
    prepareDatabase: async () => {},
    createSupervisor: () => ({
      start(label) { events.push(label); },
      shutdown() { events.push("shutdown"); },
      finished: Promise.resolve(),
    }),
    waitForWorkerReady: async () => { throw new Error("not ready"); },
  });
  assert.equal(code, 1);
  assert.deepEqual(events, ["embedded Worker", "shutdown"]);
});

test("生产与 E2E 的 dedicated App 依赖一次性迁移及 Worker 就绪，只启动 standalone Next", async () => {
  for (const file of ["docker-compose.yml", "docker-compose.e2e.yml"]) {
    const source = await readFile(new URL("../../" + file, import.meta.url), "utf8");
    const app = source.match(/^  app:(?:\r?\n    .*)+/m)?.[0];
    assert.ok(app, file);
    assert.match(app, /migrate:\s+condition: service_completed_successfully/);
    assert.match(app, /worker:\s+condition: service_healthy/);
    assert.match(app, /ENABLE_EMBEDDED_WORKER: "false"/);
    assert.match(app, /HOSTNAME: "0\.0\.0\.0"/);
    assert.match(app, /^    command: \["node", "server\.js"\]$/m);
  }
});

test("普通数据库准备只执行 migrate deploy 与 migrate status", async () => {
  const calls = [];
  await prepareDatabase({
    databaseUrl: "postgresql://test:test@127.0.0.1:5432/disposable",
    waitForDatabase: async () => {
      calls.push(["wait"]);
    },
    checkMigrationHistory: async () => {
      calls.push(["preflight"]);
    },
    runCommand: async (command) => {
      calls.push(command.args.slice(-2));
      return {
        code: 0,
        signal: null,
        timedOut: false,
        durationMs: 1,
        stdout: "",
        stderr: "",
      };
    },
  });

  assert.deepEqual(calls, [
    ["wait"],
    ["preflight"],
    ["migrate", "deploy"],
    ["migrate", "status"],
  ]);
});

test("生产启动源码不包含自动 db push、resolve 或 repair", async () => {
  const source = await readFile(new URL("../start-prod.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(source, /\bdb\s*["']?,?\s*["']push\b/i);
  assert.doesNotMatch(source, /migrate["']?,?\s*["']resolve/i);
  assert.doesNotMatch(source, /repairFailedMigration|resolveAllMigrationsAsApplied/);
});

test("embedded supervisor 使用 readyz，且区分总截止与单次请求超时", async () => {
  const config = loadSupervisorConfig({
    ENABLE_EMBEDDED_WORKER: "true",
    WORKER_INTERNAL_URL: "http://127.0.0.1:19081/internal/",
    WORKER_READY_TIMEOUT_MS: "60000",
    WORKER_READINESS_TIMEOUT_MS: "2000",
    WORKER_READINESS_REQUIRED: "true",
    WORKER_READY_POLL_INTERVAL_MS: "250",
    WORKER_SHUTDOWN_HARD_TIMEOUT_SECONDS: "10",
  });
  assert.equal(config.workerReadyDeadlineMs, 60_000);
  assert.equal(config.workerReadinessRequestTimeoutMs, 2_000);
  assert.equal(config.workerReadinessRequired, true);
  assert.equal(config.workerReadyPollIntervalMs, 250);
  assert.equal(config.workerShutdownHardTimeoutSeconds, 10);
  assert.equal(
    getWorkerReadyUrl(config),
    "http://127.0.0.1:19081/readyz",
  );

  const child = { exitCode: null, signalCode: null };
  let requestedUrl = "";
  await waitForWorkerReady(child, config, {
    fetchImpl: async (url) => {
      requestedUrl = url;
      return new Response(JSON.stringify({ status: "ready" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
    sleep: async () => {},
  });
  assert.equal(requestedUrl, "http://127.0.0.1:19081/readyz");
});

test("共享命令 runner 保留退出码并终止超时命令", async () => {
  const failed = await runCommand({
    executable: process.execPath,
    args: ["-e", "process.exit(7)"],
    capture: true,
    timeoutMs: 2_000,
  });
  assert.equal(failed.code, 7);
  assert.equal(failed.timedOut, false);

  const timedOut = await runCommand({
    executable: process.execPath,
    args: ["-e", "setInterval(() => {}, 1000)"],
    capture: true,
    timeoutMs: 100,
  });
  assert.equal(timedOut.code, TIMEOUT_EXIT_CODE);
  assert.equal(timedOut.timedOut, true);
});
