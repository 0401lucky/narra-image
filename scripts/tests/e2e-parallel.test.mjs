import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";

import { E2EHarness, E2E_OWNER_LABEL } from "../lib/e2e-safety.mjs";
import { E2E_LIMITS, E2E_SCENARIOS } from "../verify-e2e.mjs";
import { assertE2EGroups, E2E_GROUPS, main } from "../verify-e2e-parallel.mjs";

const source = {
  E2E_SKIP_BUILD: "1", E2E_APP_IMAGE: "local/app:checked", E2E_WORKER_IMAGE: "local/worker:checked",
  E2E_POSTGRES_IMAGE: "local/postgres:checked",
};
const endpoint = "unix:///var/run/docker.sock";
const app = `sha256:${"a".repeat(64)}`;
const worker = `sha256:${"b".repeat(64)}`;
const images = new Map([["app", app], ["worker", worker]]);
const quiet = () => {};

test("the three balanced groups cover every serial scenario exactly once", () => {
  assert.deepEqual(E2E_GROUPS, [
    ["embedded", "dedicated", "conflict", "schema", "dbdown", "propagate", "canvas-embedded"],
    ["canvas-dedicated", "image-embedded"],
    ["canvas-mismatch", "image-dedicated"],
  ]);
  assert.deepEqual(E2E_GROUPS.flat().sort(), [...E2E_SCENARIOS].sort());
  const [first, second, third] = E2E_GROUPS;
  assert.throws(() => assertE2EGroups([first, second]), /three/);
  assert.throws(() => assertE2EGroups([first, [...second, ...third], []]), /Empty/);
  assert.throws(() => assertE2EGroups([first, second, third.slice(1)]), /Missing/);
  assert.throws(() => assertE2EGroups([first, [...second, first[0]], third]), /Duplicate/);
  assert.throws(() => assertE2EGroups([first, second, [third[0], third[0]]]), /Duplicate/);
  assert.throws(() => assertE2EGroups([first, second, [third[0], "unknown"]]), /unknown/);
});

test("no group can build or run without both explicit local images", async (t) => {
  t.mock.method(console, "error", quiet);
  const started = [];
  for (const override of [
    { E2E_SKIP_BUILD: undefined }, { E2E_SKIP_BUILD: "0" }, { E2E_APP_IMAGE: "" },
    { E2E_WORKER_IMAGE: " " }, { E2E_WORKER_IMAGE: source.E2E_APP_IMAGE },
  ]) {
    assert.equal(await main({ source: { ...source, ...override }, runGroup: (group) => started.push(group) }), 2);
  }
  assert.deepEqual(started, []);
});

test("CI requires both archive-verified image IDs before starting any group", async (t) => {
  t.mock.method(console, "error", quiet);
  for (const ids of [
    {}, { E2E_EXPECTED_APP_ID: app },
    { E2E_EXPECTED_APP_ID: app, E2E_EXPECTED_WORKER_ID: "" },
    { E2E_EXPECTED_APP_ID: "local/app:checked", E2E_EXPECTED_WORKER_ID: worker },
    { E2E_EXPECTED_APP_ID: app, E2E_EXPECTED_WORKER_ID: app },
  ]) {
    let started = false;
    assert.equal(await main({
      source: { ...source, ...ids, GITHUB_ACTIONS: "true" },
      runGroup: () => { started = true; },
    }), 2);
    assert.equal(started, false);
  }
});

test("even identical retags across all groups cannot substitute for the verified archives", async () => {
  for (const [observed, expectedCode] of [[images, 0], [new Map(images).set("app", `sha256:${"c".repeat(64)}`), 1]]) {
    let passedPreflight = 0;
    const code = await main({
      source: { ...source, GITHUB_ACTIONS: "true", E2E_EXPECTED_APP_ID: app, E2E_EXPECTED_WORKER_ID: worker },
      log: quiet,
      runGroup: ({ verifyPreflight }) => {
        verifyPreflight(endpoint, observed);
        passedPreflight++;
        return 0;
      },
    });
    assert.equal(code, expectedCode);
    assert.equal(passedPreflight, expectedCode === 0 ? 3 : 0);
  }
});

test("missing prebuilt images stop all three real preflights without a pull, build or resource creation", async (t) => {
  t.mock.method(console, "error", quiet);
  const inspected = new Map();
  const unexpected = [];
  t.mock.method(E2EHarness.prototype, "docker", function (args) {
    const operation = args.slice(0, 2).join(" ");
    if (operation === "context show") return { code: 0, stdout: "local" };
    if (operation === "context inspect") return { code: 0, stdout: JSON.stringify(endpoint) };
    if (operation === "info --format") return { code: 0, stdout: "linux 29.0" };
    if (operation === "image inspect") {
      const { owner } = this.configuration;
      if (!inspected.has(owner)) inspected.set(owner, []);
      inspected.get(owner).push(args.at(-1));
      return { code: 1 };
    }
    unexpected.push(operation);
    throw new Error("Unexpected Docker operation");
  });
  assert.equal(await main({ source, log: quiet }), 2);
  assert.equal(inspected.size, 3);
  for (const names of inspected.values()) {
    assert.deepEqual(names, [source.E2E_POSTGRES_IMAGE, source.E2E_APP_IMAGE, source.E2E_WORKER_IMAGE]);
  }
  assert.deepEqual(unexpected, []);
});

test("starts all groups together with a fixed pair, ignores selectors and logs elapsed time", async () => {
  const gate = Promise.withResolvers();
  const started = [];
  const logs = [];
  const result = main({
    source: { ...source, E2E_SCENARIOS: "embedded", DOCKER_HOST: "tcp://invalid", DATABASE_URL: "ignored" },
    log: (line) => logs.push(line),
    runGroup: async (group) => {
      started.push(group);
      group.verifyPreflight(endpoint, images);
      await gate.promise;
      return 0;
    },
  });
  assert.deepEqual(started.map((group) => group.scenarioLabels), E2E_GROUPS);
  for (const group of started) assert.deepEqual(group.source, source);
  gate.resolve();
  assert.equal(await result, 0);
  for (const n of [1, 2, 3]) {
    assert.match(logs.find((line) => line.includes(`group-${n}] PASS`)), /duration_ms=\d+ exit_code=0$/);
  }
});

test("a thrown error cannot short-circuit other groups or their final cleanup", async () => {
  const cleanup = Promise.withResolvers();
  const finished = [];
  let settled = false;
  const result = main({ source, log: quiet, runGroup: ({ scenarioLabels, verifyPreflight }) => {
    verifyPreflight(endpoint, images);
    const label = scenarioLabels[0];
    if (label === "canvas-dedicated") throw new Error("runner failed");
    if (label === "canvas-mismatch") return Promise.reject(new Error("cleanup failed"));
    return cleanup.promise.finally(() => finished.push(label));
  } }).then((code) => { settled = true; return code; });
  await setImmediate();
  assert.equal(settled, false);
  cleanup.resolve(124);
  assert.equal(await result, 124);
  assert.deepEqual(finished, ["embedded"]);
});

test("only a verified, explicit zero from every group can pass", async () => {
  for (const fail of [
    () => { throw new Error("unexpected"); }, () => Promise.reject(new Error("cleanup")),
    () => 0, // bypassed the local image preflight
    (check) => { check("unix:///other.sock", images); return 0; },
    (check) => { check(endpoint, new Map(images).set("worker", app)); return 0; },
    (check) => { check(endpoint, new Map(images).set("app", `sha256:${"c".repeat(64)}`)); return 0; },
    ...[undefined, null, "0", false, -1, 256, 10, 37].map((code) => (check) => {
      check(endpoint, images);
      return code;
    }),
  ]) {
    const code = await main({ source, log: quiet, runGroup: ({ scenarioLabels, verifyPreflight }) => {
      if (scenarioLabels[0] === "canvas-mismatch") return fail(verifyPreflight);
      verifyPreflight(endpoint, images);
      return 0;
    } });
    assert.ok(code > 0 && code <= 255);
  }
});

test("real group runners clean only their own networks after a topology failure and preserve the failure code", async (t) => {
  t.mock.method(console, "error", quiet);
  const networks = new Map();
  const removed = [];
  const budgets = [];
  const unexpected = [];
  t.mock.method(E2EHarness.prototype, "preflight", function () {
    this.endpoint = endpoint;
    this.localImages = images;
    this.preflightPassed = true;
  });
  t.mock.method(E2EHarness.prototype, "docker", function (args, options) {
    const project = [...this.projects][0];
    const name = project?.networkName;
    const network = networks.get(name);
    const ok = (stdout = "") => ({ code: 0, stdout });
    const operation = args.slice(0, 2).join(" ");
    if (operation === "container ls") return ok();
    if (operation === "network ls") return ok(network?.Id);
    if (operation === "network create") {
      const Id = String(networks.size + 1).repeat(64);
      const Labels = Object.fromEntries(args.flatMap((arg, i) => arg === "--label" ? [args[i + 1].split("=")] : []));
      networks.set(name, { Id, Name: args.at(-1), Internal: args.includes("--internal"), Labels });
      return ok(Id);
    }
    if (operation === "network inspect") return ok(JSON.stringify(network));
    if (operation === "network rm") {
      removed.push({ id: args.at(-1), owner: this.configuration.owner });
      budgets.push(options.deadlineAt - Date.now());
      return ok();
    }
    unexpected.push(operation);
    throw new Error("Unexpected Docker operation");
  });
  t.mock.method(E2EHarness.prototype, "compose", () => ({ code: 37 }));
  assert.equal(await main({ source, log: quiet }), 37);
  assert.deepEqual(unexpected, []);
  assert.equal(networks.size, 3);
  assert.equal(new Set(removed.map(({ owner }) => owner)).size, 3);
  assert.ok(budgets.every((budget) => budget > 0 && budget <= E2E_LIMITS.cleanupMs));
  assert.deepEqual(removed.sort((a, b) => a.id.localeCompare(b.id)), [...networks.values()].map((network) => ({
    id: network.Id, owner: network.Labels[E2E_OWNER_LABEL],
  })));
});
