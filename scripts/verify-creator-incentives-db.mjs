#!/usr/bin/env node

import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertFixedTargets, runStage } from "./lib/command-runner.mjs";
import {
  assertDockerPrerequisites, buildDatabaseUrl, cleanupPostgres, createDatabase,
  createPostgresResource, runPsql, startPostgres, waitForPostgres,
} from "./lib/disposable-postgres.mjs";
import {
  cleanupDisposablePrismaWorkspace, createDisposablePrismaWorkspace, disposableTestEnvironment,
} from "./lib/disposable-test-environment.mjs";

import { listLocalMigrations } from "./lib/migration-safety.mjs";
import { assertCreatorLegacyProjection, creatorLegacyProjection, creatorLegacySeed } from "./lib/creator-incentives-db-fixture.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const migrationsRoot = path.join(root, "prisma", "migrations");
const creatorMigration = "20261214150000_creator_incentives";
const configTarget = "vitest.creator-incentives.config.ts";
const testDirectory = "src/tests/integration/creator-incentives";
const deadlineAt = Date.now() + 420_000;
const options = { scope: "creator-incentives:db", deadlineAt: deadlineAt - 20_000 };
const resource = createPostgresResource({
  prefix: "narra-creator-db-", ownerLabelKey: "com.narra.creator-db.owner", databaseUser: "creator_qa",
});

const workspaces = [];
try {
  assertFixedTargets(root, [
    configTarget, `${testDirectory}/verify-disposable-db.ts`, "node_modules/prisma/build/index.js",
    ...["core", "publish", "likes", "risk", "center", "admin"].map((name) => `${testDirectory}/${name}.test.ts`),
  ], options.scope);
  await assertDockerPrerequisites(resource, options);
  await startPostgres(resource, options);
  await waitForPostgres(resource, options);

  const migrations = listLocalMigrations(migrationsRoot);
  const creatorIndex = migrations.findIndex(({ name }) => name === creatorMigration);
  if (creatorIndex < 1) throw new Error("Creator migration must follow existing history");
  const workspace = createDisposablePrismaWorkspace({ prefix: "narra-creator-contracts-prisma-" });
  workspaces.push(workspace);
  const previousPath = path.join(workspace.directory, "previous-migrations");
  mkdirSync(previousPath);
  const lockPath = path.join(migrationsRoot, "migration_lock.toml");
  if (existsSync(lockPath)) copyFileSync(lockPath, path.join(previousPath, "migration_lock.toml"));
  for (const { name } of migrations.slice(0, creatorIndex)) {
    const directory = path.join(previousPath, name);
    mkdirSync(directory);
    copyFileSync(path.join(migrationsRoot, name, "migration.sql"), path.join(directory, "migration.sql"));
  }
  const previous = createDisposablePrismaWorkspace({
    prefix: "narra-creator-contracts-prisma-", migrationsPath: previousPath,
  });
  workspaces.push(previous);

  for (const scenario of ["upgrade", "fresh"]) {
    const databaseName = `narra_creator_test_${randomBytes(8).toString("hex")}`;
    await createDatabase(resource, databaseName, options);
    const url = buildDatabaseUrl(resource, databaseName);
    const env = disposableTestEnvironment(url, {
      CREATOR_INCENTIVES_TEST_DATABASE_URL: url,
      CREATOR_INCENTIVES_TEST_OWNER: resource.ownerToken,
    });
    async function run(label, executable, args) {
      const result = await runStage({ label, executable, args, cwd: root, env }, options);
      if (result.code !== 0) throw new Error(`${label} failed (exit ${result.code})`);
    }
    const prisma = (label, configPath, ...args) => run(label, process.execPath, [
      path.join(root, "node_modules/prisma/build/index.js"), ...args, "--config", configPath,
    ]);
    const sql = (label, command) => runPsql(resource, { ...options, databaseName, tuplesOnly: true, label, command });

    if (scenario === "upgrade") {
      await prisma("Deploy previous migrations", previous.configPath, "migrate", "deploy");
      await sql("Seed legacy acceptance fixtures", creatorLegacySeed);
    }
    await prisma(`${scenario}: deploy complete migration history`, workspace.configPath, "migrate", "deploy");
    await prisma(`${scenario}: verify no schema drift`, workspace.configPath, "migrate", "diff",
      "--from-config-datasource", "--to-schema", path.join(root, "prisma/schema.prisma"), "--exit-code");
    if (scenario === "upgrade") {
      const result = await sql("Read legacy upgrade projection", creatorLegacyProjection);
      assertCreatorLegacyProjection(JSON.parse(result.stdout.trim()));
      console.log("Legacy upgrade retained check-in, balance and provable deduplication facts without any award.");
    } else {
      await prisma("Generate isolated Prisma client", workspace.configPath, "generate");
      await sql("Bind transaction test database to this runner",
        `CREATE SCHEMA "_creator_incentives_test"; CREATE TABLE "_creator_incentives_test"."owner" (token UUID PRIMARY KEY);
         INSERT INTO "_creator_incentives_test"."owner" VALUES ('${resource.ownerToken}');`);
      await run("Creator incentives real PostgreSQL tests", "pnpm", ["exec", "vitest", "run", "--config", configTarget]);
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Creator incentives DB verification failed");
  process.exitCode = 1;
} finally {
  const containerCleaned = await cleanupPostgres(resource, { ...options, deadlineAt });
  const directoriesCleaned = workspaces.reverse().map(cleanupDisposablePrismaWorkspace).every(Boolean);
  if (!containerCleaned || !directoriesCleaned) {
    process.exitCode = 1;
  }
}
