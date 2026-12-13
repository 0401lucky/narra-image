#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";

import { runStage } from "./lib/command-runner.mjs";
import { e2eFailure, e2eSystemEnvironment } from "./lib/e2e-safety.mjs";
import { assertDigest } from "./lib/image-release.mjs";
import { E2E_SCENARIOS, main as runE2E } from "./verify-e2e.mjs";

// Balance the measured serial durations (249s, 329s, 255s). Each group owns
// one harness and runs its scenarios serially, including project cleanup.
export const E2E_GROUPS = Object.freeze([
  ["embedded", "dedicated", "conflict", "schema", "dbdown", "propagate", "canvas-embedded"],
  ["canvas-dedicated", "image-embedded"],
  ["canvas-mismatch", "image-dedicated"],
].map(Object.freeze));

export function assertE2EGroups(groups) {
  const remaining = new Set(E2E_SCENARIOS);
  if (remaining.size !== E2E_SCENARIOS.length) throw e2eFailure("Duplicate serial E2E scenario");
  if (groups.length !== 3) throw e2eFailure("Expected three E2E groups");
  for (const group of groups) {
    if (!Array.isArray(group) || !group.length) throw e2eFailure("Empty E2E group");
    for (const label of group) {
      if (!remaining.delete(label)) throw e2eFailure("Duplicate or unknown E2E scenario");
    }
  }
  if (remaining.size) throw e2eFailure(`Missing E2E scenarios: ${[...remaining].join(", ")}`);
}

export async function main({ source = process.env, runGroup = runE2E, log = console.log } = {}) {
  assertE2EGroups(E2E_GROUPS);
  const app = source.E2E_APP_IMAGE?.trim();
  const worker = source.E2E_WORKER_IMAGE?.trim();
  if (source.E2E_SKIP_BUILD !== "1" || !app || !worker || app === worker) {
    console.error("[verify:e2e] Parallel verification requires E2E_SKIP_BUILD=1 and distinct local E2E_APP_IMAGE and E2E_WORKER_IMAGE");
    return 2;
  }
  const expectedAppId = source.E2E_EXPECTED_APP_ID;
  const expectedWorkerId = source.E2E_EXPECTED_WORKER_ID;
  const requireCandidateIds = source.GITHUB_ACTIONS === "true" ||
    expectedAppId !== undefined || expectedWorkerId !== undefined;
  if (requireCandidateIds) {
    try {
      assertDigest(expectedAppId);
      assertDigest(expectedWorkerId);
      if (expectedAppId === expectedWorkerId) throw e2eFailure("Identical App and Worker image IDs");
    } catch {
      console.error("[verify:e2e] Parallel verification requires two distinct, valid candidate image IDs");
      return 2;
    }
  }
  const shared = Object.freeze({
    ...e2eSystemEnvironment(source), E2E_SKIP_BUILD: "1", E2E_APP_IMAGE: app,
    E2E_WORKER_IMAGE: worker, E2E_POSTGRES_IMAGE: source.E2E_POSTGRES_IMAGE,
  });
  let candidate;
  const results = await Promise.allSettled(E2E_GROUPS.map(async (scenarioLabels, index) => {
    const scope = `verify:e2e:group-${index + 1}`;
    const started = performance.now();
    let verified = false;
    let exitCode = 1;
    log(`[${scope}] START scenarios=${scenarioLabels.join(",")}`);
    try {
      const code = await runGroup({
        source: shared, scenarioLabels,
        run: (command, options) => runStage(command, { ...options, scope }),
        verifyPreflight(endpoint, images) {
          const appId = images.get("app");
          const workerId = images.get("worker");
          if (requireCandidateIds && (appId !== expectedAppId || workerId !== expectedWorkerId)) {
            throw e2eFailure("Local App or Worker image differs from the verified candidate archive");
          }
          candidate ??= { endpoint, appId, workerId };
          if (!endpoint || !appId || !workerId || appId === workerId || endpoint !== candidate.endpoint
            || appId !== candidate.appId || workerId !== candidate.workerId) {
            throw e2eFailure("E2E groups require the same local Docker endpoint and pair of distinct image IDs");
          }
          verified = true;
        },
      });
      if (code === 0 && verified) exitCode = 0;
      else if (Number.isInteger(code) && code > 0 && code <= 255) exitCode = code;
      return exitCode;
    } finally {
      log(`[${scope}] ${exitCode ? "FAIL" : "PASS"} duration_ms=${Math.round(performance.now() - started)} exit_code=${exitCode}`);
    }
  }));
  // Report the first failure in plan order only after every harness has drained.
  const failure = results.find((result) => result.status === "rejected" || result.value !== 0);
  return failure?.status === "rejected" ? 1 : failure?.value ?? 0;
}

if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) process.exitCode = await main();
