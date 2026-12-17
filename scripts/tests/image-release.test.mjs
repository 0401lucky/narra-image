import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { assertReleaseContext, currentMainSha, finishRelease, GhcrRegistry, ImageReleaseError, prepareRelease, RELEASE_IMAGES, RELEASE_LICENSE, RELEASE_REPOSITORY, RELEASE_SOURCE } from "../lib/image-release.mjs";
import { main as publishImages } from "../publish-images.mjs";

const sha = "a".repeat(40), laterSha = "b".repeat(40);
const context = { repository: RELEASE_REPOSITORY, eventName: "push", ref: "refs/heads/main", sha,
  gates: Object.fromEntries(["verify-ci", "verify-migrations", "verify-e2e"].map((key) => [key, { result: "success" }])) };
const digest = (bytes) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
const bytes = (value) => Buffer.from(JSON.stringify(value));
const json = (value, status = 200, headers = {}) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", ...headers } });

function fixtureImage(options = {}) {
  const config = bytes({ os: options.os ?? "linux", architecture: options.architecture ?? "amd64", config: { Labels: {
    "org.opencontainers.image.source": options.source ?? RELEASE_SOURCE,
    "org.opencontainers.image.revision": options.sha ?? sha,
    "org.opencontainers.image.licenses": options.license ?? RELEASE_LICENSE,
  } } });
  const manifest = bytes({ schemaVersion: 2, mediaType: "application/vnd.oci.image.manifest.v1+json",
    config: { mediaType: "application/vnd.oci.image.config.v1+json", digest: digest(config), size: config.length }, layers: [] });
  return { config, manifest, digest: digest(manifest) };
}
function registryFixture(options = {}) {
  const values = new Map(Object.values(RELEASE_IMAGES).map((image) => [image, fixtureImage()]));
  const requests = [], writes = [], tokens = [];
  const privateImages = new Set(options.privateImages ?? []);
  const fetcher = async (input, init = {}) => {
    const url = new URL(input), headers = new Headers(init.headers);
    requests.push({ url, method: init.method ?? "GET", headers });
    assert.equal(init.redirect, "manual");
    assert(init.signal instanceof AbortSignal);
    if (url.pathname === "/token") {
      const authenticated = headers.has("Authorization");
      const scope = url.searchParams.get("scope"), name = scope.split(":")[1];
      tokens.push({ authenticated, scope });
      if (options.denied || (!authenticated && privateImages.has(`ghcr.io/${name}`))) return json({ errors: [{ code: "DENIED" }] }, 403);
      return json({ token: authenticated ? "authenticated-registry-token" : "anonymous-registry-token" });
    }
    const match = /^\/v2\/(0401lucky\/narra-image-(?:app|worker))\/(manifests|blobs)\/(.+)$/.exec(url.pathname);
    assert(match, url.pathname);
    const image = `ghcr.io/${match[1]}`, item = values.get(image);
    assert.match(headers.get("Authorization"), /^Bearer (authenticated|anonymous)-registry-token$/);
    if (init.method === "PUT") {
      assert.equal(match[3], "latest"); writes.push({ image, bytes: Buffer.from(init.body), digest: digest(init.body) });
      if (options.failSecondPut && writes.length === 2) return json({ message: "unavailable" }, 503);
      return new Response(null, { status: 201, headers: { "docker-content-digest": digest(init.body) } });
    }
    if (!item) return json({ errors: [{ code: options.missingCode ?? "MANIFEST_UNKNOWN" }] }, 404);
    const body = match[2] === "blobs" ? item.config : match[3].startsWith("sha-") ? (item.index ?? item.manifest) : item.manifest;
    return new Response(body, { headers: { "docker-content-digest": options.badDigest ? `sha256:${"c".repeat(64)}` : digest(body) } });
  };
  const registry = new GhcrRegistry({ actor: "maintainer", token: "test-job-token", fetcher });
  const anonymous = new GhcrRegistry({ fetcher });
  const expected = () => Object.fromEntries(Object.entries(RELEASE_IMAGES).map(([key, image]) => [key, digest(values.get(image)?.index ?? values.get(image)?.manifest ?? Buffer.alloc(0))]));
  return { registry, anonymous, expected, values, requests, writes, tokens, fetcher };
}

const readOutput = async (file) => Object.fromEntries((await readFile(file, "utf8")).trim().split("\n").map((line) => line.split("=")));
async function candidateFixture(t) {
  const directory = await mkdtemp(path.join(tmpdir(), "narra-candidates-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const calls = [], metadata = {}, responses = {}, prepared = { source_tag: `sha-${sha}` };
  const hashes = { artifact_id: "1234" }, verified = {};
  for (const [name, image] of Object.entries(RELEASE_IMAGES)) {
    const reference = `${image}:sha-${sha}`, archive = bytes({ name, image, sha });
    await writeFile(path.join(directory, `${name}.tar`), archive);
    hashes[`${name}_sha256`] = digest(archive).slice(7);
    const id = digest(`local-${name}`);
    verified[`${name}_id`] = id;
    prepared[`${name}_image`] = image;
    prepared[`${name}_build`] = "true";
    prepared[`${name}_digest`] = "";
    metadata[reference] = {
      Id: id, RepoTags: [reference], Os: "linux", Architecture: "amd64",
      Config: JSON.parse(fixtureImage().config).config,
    };
    responses[reference] = `layer: Pushed\nsha-${sha}: digest: ${digest(`manifest-${name}`)} size: 4527\n`;
  }
  const docker = (args) => {
    calls.push(args);
    if (args[0] === "load" && args[1] === "--input") {
      const name = path.basename(args[2], ".tar");
      assert.equal(args[2], path.join(directory, `${name}.tar`));
      return `Loaded image: ${RELEASE_IMAGES[name]}:sha-${sha}\n`;
    }
    if (args[0] === "image" && args[1] === "inspect") return JSON.stringify([metadata[args[2]]]);
    if (args[0] === "push") return responses[args[1]];
    assert.fail("Unexpected Docker command");
  };
  const gates = (outputs) => JSON.stringify({ ...context.gates, "verify-e2e": { result: "success", outputs } });
  const env = {
    CANDIDATE_DIR: directory, GITHUB_SHA: sha, GITHUB_REPOSITORY: context.repository, GITHUB_REF: context.ref,
    GITHUB_EVENT_NAME: context.eventName, GITHUB_OUTPUT: path.join(directory, "outputs"),
    RELEASE_GATE_RESULTS: gates(hashes), RELEASE_PREPARED: JSON.stringify(prepared), RELEASE_VERIFIED: JSON.stringify(verified),
  };
  return { docker, calls, env, metadata, responses, hashes, verified, prepared, gates };
}

test("publication rejects PRs, forks, arbitrary refs/SHAs and every non-success gate", () => {
  assert.deepEqual(assertReleaseContext(context), { sha, tag: `sha-${sha}` });
  for (const patch of [{ eventName: "pull_request" }, { eventName: "pull_request_target" }, { repository: "attacker/narra-image" }, { ref: "refs/tags/v1" }, { sha: "main; command" }, { sha: "a".repeat(7) }]) {
    assert.throws(() => assertReleaseContext({ ...context, ...patch }), { code: "UNTRUSTED_RELEASE" });
  }
  for (const name of Object.keys(context.gates)) for (const result of ["failure", "cancelled", "skipped", "", undefined]) {
    assert.throws(() => assertReleaseContext({ ...context, gates: { ...context.gates, [name]: { result } } }), { code: "UNVERIFIED_RELEASE" });
  }
});

test("prepare reuses immutable source digests and marks only genuinely missing manifests", async () => {
  const fixture = registryFixture();
  const both = await prepareRelease(context, fixture.registry);
  assert.equal(both.images.app.build, false); assert.equal(both.images.worker.build, false);
  assert.equal(both.images.app.digest, fixture.expected().app);
  fixture.values.delete(RELEASE_IMAGES.worker);
  const partial = await prepareRelease(context, fixture.registry);
  assert.equal(partial.images.app.digest, both.images.app.digest);
  assert.equal(partial.images.worker.build, true); assert.equal(partial.images.worker.digest, "");
  assert.equal(fixture.writes.length, 0);
});

test("CLI bootstraps two absent package names and carries push or reused digests into the public summary", async (t) => {
  const fixture = registryFixture({ missingCode: "NAME_UNKNOWN" });
  fixture.values.clear();
  const prefix = path.join(tmpdir(), `narra-release-cli-${randomUUID()}`);
  const output = `${prefix}.output`, reusedOutput = `${prefix}.reused`, summary = `${prefix}.summary`;
  t.after(async () => { await Promise.all([output, reusedOutput, summary].map((file) => rm(file, { force: true }))); });
  const logs = [];
  t.mock.method(console, "log", (message) => logs.push(message));
  t.mock.method(globalThis, "fetch", async (url, init) => new URL(url).hostname === "api.github.com"
    ? json({ object: { sha } }) : fixture.fetcher(url, init));
  const environment = {
    GITHUB_REPOSITORY: context.repository, GITHUB_EVENT_NAME: context.eventName, GITHUB_REF: context.ref,
    GITHUB_SHA: sha, GITHUB_ACTOR: "maintainer", GITHUB_TOKEN: "test-job-token",
    RELEASE_GATE_RESULTS: JSON.stringify(context.gates), GITHUB_OUTPUT: output,
  };
  await publishImages("prepare", environment);
  assert.deepEqual(await readOutput(output), {
    source_tag: `sha-${sha}`, app_image: RELEASE_IMAGES.app, app_build: "true", app_digest: "",
    worker_image: RELEASE_IMAGES.worker, worker_build: "true", worker_digest: "",
  });
  assert.equal(fixture.tokens.length, 2);
  assert(fixture.tokens.every((token) => token.authenticated && token.scope.endsWith(":pull,push")));
  assert.equal(fixture.writes.length, 0);

  const { env, docker } = await candidateFixture(t);
  await publishImages("push", { ...env, RELEASE_PREPARED: JSON.stringify(await readOutput(output)) }, (args) => {
    if (args[0] !== "push") return docker(args);
    const image = args[1].split(":")[0], item = fixtureImage();
    fixture.values.set(image, item);
    return `sha-${sha}: digest: ${item.digest} size: ${item.manifest.length}\n`;
  });
  const pushed = await readOutput(env.GITHUB_OUTPUT);
  const expected = { app: pushed.app_digest, worker: pushed.worker_digest };
  assert.deepEqual(expected, fixture.expected());
  await publishImages("finish", {
    ...environment, APP_EXPECTED_DIGEST: expected.app, WORKER_EXPECTED_DIGEST: expected.worker,
    GITHUB_STEP_SUMMARY: summary,
  });
  const result = JSON.parse(logs.at(-1));
  assert.equal(result.status, "published");
  assert.equal(result.anonymousAccess, true);
  assert.deepEqual(result.images.map((image) => image.digest), Object.values(expected));
  const rendered = await readFile(summary, "utf8");
  for (const [name, image] of Object.entries(RELEASE_IMAGES)) assert(rendered.includes(`${image}@${expected[name]}`));
  assert(!rendered.includes(environment.GITHUB_TOKEN));
  assert(!logs.join("\n").includes(environment.GITHUB_TOKEN));

  await publishImages("prepare", { ...environment, GITHUB_OUTPUT: reusedOutput });
  const reused = await readOutput(reusedOutput);
  assert.equal(reused.app_build, "false"); assert.equal(reused.worker_build, "false");
  assert.equal(reused.app_digest, expected.app); assert.equal(reused.worker_digest, expected.worker);
  assert.equal(fixture.writes.length, 2);
  await publishImages("finish", { ...environment, APP_EXPECTED_DIGEST: reused.app_digest, WORKER_EXPECTED_DIGEST: reused.worker_digest });
  assert.equal(JSON.parse(logs.at(-1)).status, "published");
});

test("unprivileged E2E exports fixed tags and archive checksums, publication verifies both without credentials", async (t) => {
  const { env, docker, hashes, verified, gates } = await candidateFixture(t);
  const output = path.join(env.CANDIDATE_DIR, "candidates");
  await publishImages("candidates", { GITHUB_SHA: sha, CANDIDATE_DIR: env.CANDIDATE_DIR, GITHUB_OUTPUT: output }, docker);
  const tested = await readOutput(output);
  assert.deepEqual(tested, {
    app_image: `${RELEASE_IMAGES.app}:sha-${sha}`, worker_image: `${RELEASE_IMAGES.worker}:sha-${sha}`,
    app_sha256: hashes.app_sha256, worker_sha256: hashes.worker_sha256,
    app_id: verified.app_id, worker_id: verified.worker_id,
  });
  await publishImages("verify", { ...env, RELEASE_GATE_RESULTS: gates({ ...tested, artifact_id: hashes.artifact_id }) }, docker);
  assert.deepEqual(await readOutput(env.GITHUB_OUTPUT), verified);
});

test("invalid artifact identity or a damaged second archive aborts before either Docker load", async (t) => {
  const { env, docker, calls, gates, hashes } = await candidateFixture(t);
  for (const artifact_id of [undefined, "", "0", "1234,1235"]) {
    await assert.rejects(publishImages("verify", { ...env, RELEASE_GATE_RESULTS: gates({ ...hashes, artifact_id }) }, docker), { code: "INVALID_ARTIFACT" });
  }
  for (const patch of [{ app_sha256: undefined }, { worker_sha256: hashes.app_sha256 }]) {
    await assert.rejects(publishImages("verify", { ...env, RELEASE_GATE_RESULTS: gates({ ...hashes, ...patch }) }, docker), { code: "ARCHIVE_DIGEST_MISMATCH" });
  }
  await writeFile(path.join(env.CANDIDATE_DIR, "worker.tar"), "changed after E2E");
  await assert.rejects(publishImages("verify", env, docker), { code: "ARCHIVE_DIGEST_MISMATCH" });
  await rm(path.join(env.CANDIDATE_DIR, "worker.tar"));
  await assert.rejects(publishImages("verify", env, docker), { code: "INVALID_CANDIDATE" });
  assert.deepEqual(calls, []);
});

test("E2E and publication both reject incorrect archive tags, role, platform or OCI labels", async (t) => {
  const { env, docker, metadata, verified } = await candidateFixture(t);
  const ref = `${RELEASE_IMAGES.worker}:sha-${sha}`, worker = metadata[ref];
  for (const mode of ["candidates", "verify"]) {
    await assert.rejects(publishImages(mode, env, () => "Loaded image: untrusted/worker:latest\n"), { code: "IMAGE_IDENTITY_MISMATCH" });
    for (const patch of [
      { RepoTags: [`${RELEASE_IMAGES.app}:sha-${sha}`] }, { Id: verified.app_id },
      { Os: "windows" }, { Architecture: "arm64" },
      ...[{ sha: laterSha }, { source: "foreign" }, { license: "MIT" }].map((options) => ({ Config: JSON.parse(fixtureImage(options).config).config })),
    ]) {
      metadata[ref] = { ...worker, ...patch };
      await assert.rejects(publishImages(mode, env, docker), { code: patch.Os || patch.Architecture ? "INVALID_PLATFORM" : "IMAGE_IDENTITY_MISMATCH" });
    }
  }
});

test("push uses server digests for missing fixed tags and preserves the prepared digest on a partial retry", async (t) => {
  const { env, docker, calls, prepared } = await candidateFixture(t);
  const app = `${RELEASE_IMAGES.app}:sha-${sha}`, worker = `${RELEASE_IMAGES.worker}:sha-${sha}`;
  const pushes = () => calls.filter(([op]) => op === "push");
  await publishImages("push", env, docker);
  assert.deepEqual(pushes(), [["push", app], ["push", worker]]);
  assert.deepEqual(await readOutput(env.GITHUB_OUTPUT), { app_digest: digest("manifest-app"), worker_digest: digest("manifest-worker") });
  calls.length = 0;
  const retry = { ...prepared, app_build: "false", app_digest: digest("original-app") };
  const output = path.join(env.CANDIDATE_DIR, "retry");
  await publishImages("push", { ...env, RELEASE_PREPARED: JSON.stringify(retry), GITHUB_OUTPUT: output }, docker);
  assert.deepEqual(pushes(), [["push", worker]]);
  assert.deepEqual(await readOutput(output), { app_digest: retry.app_digest, worker_digest: digest("manifest-worker") });
});

test("untrusted runs, invalid preparation or a retagged Worker prevent even the first push", async (t) => {
  const { env, docker, calls, prepared, metadata } = await candidateFixture(t);
  for (const mode of ["verify", "push"]) {
    await assert.rejects(publishImages(mode, { ...env, GITHUB_EVENT_NAME: "pull_request" }, docker), { code: "UNTRUSTED_RELEASE" });
    await assert.rejects(publishImages(mode, { ...env, RELEASE_GATE_RESULTS: "{}" }, docker), { code: "UNVERIFIED_RELEASE" });
  }
  assert.deepEqual(calls, []);
  for (const patch of [{ source_tag: "latest" }, { worker_image: RELEASE_IMAGES.app }, { worker_build: undefined }, { worker_digest: digest("existing") }]) {
    await assert.rejects(publishImages("push", { ...env, RELEASE_PREPARED: JSON.stringify({ ...prepared, ...patch }) }, docker), { code: "INVALID_PREPARATION" });
  }
  metadata[`${RELEASE_IMAGES.worker}:sha-${sha}`].Id = digest("changed");
  await assert.rejects(publishImages("push", env, docker), { code: "IMAGE_IDENTITY_MISMATCH" });
  assert(!calls.some(([op]) => op === "push"));
});

test("a failed push or ambiguous, absent or wrong-tag digest cannot produce publication outputs", async (t) => {
  const { env, docker, responses } = await candidateFixture(t);
  const app = `${RELEASE_IMAGES.app}:sha-${sha}`, line = responses[app];
  for (const output of ["", digest("local"), line + line, line.replace(sha, laterSha), line.replace("sha256:", "invalid:")]) {
    responses[app] = output;
    await assert.rejects(publishImages("push", env, docker), { code: "INVALID_PUSH_DIGEST" });
  }
  await assert.rejects(publishImages("push", env, (args) => {
    if (args[0] === "push") throw new Error("push failed");
    return docker(args);
  }), /push failed/);
  await assert.rejects(readFile(env.GITHUB_OUTPUT), { code: "ENOENT" });
});

test("denied, network, malformed and integrity failures never become build-missing", async () => {
  await assert.rejects(prepareRelease(context, registryFixture({ denied: true }).registry), { code: "REGISTRY_DENIED" });
  const network = new GhcrRegistry({ fetcher: async () => { throw new Error("secret=must-not-surface"); } });
  await assert.rejects(prepareRelease(context, network), (error) => error.code === "REGISTRY_REQUEST_FAILED" && !error.message.includes("must-not-surface"));
  const malformed = new GhcrRegistry({ fetcher: async () => new Response("not JSON") });
  await assert.rejects(prepareRelease(context, malformed), { code: "REGISTRY_RESPONSE_INVALID" });
  await assert.rejects(prepareRelease(context, new GhcrRegistry({ fetcher: async () => json(null) })), { code: "REGISTRY_RESPONSE_INVALID" });
  await assert.rejects(prepareRelease(context, registryFixture({ badDigest: true }).registry), { code: "REGISTRY_DIGEST_MISMATCH" });
  const false404 = new GhcrRegistry({ fetcher: async (url) => new URL(url).pathname === "/token" ? json({ token: "token" }) : json({ message: "routing failure" }, 404) });
  await assert.rejects(prepareRelease(context, false404), { code: "REGISTRY_HTTP_ERROR" });
});

test("existing image platform, source, revision and license must match exactly", async () => {
  for (const options of [{ architecture: "arm64" }, { os: "windows" }, { source: "https://attacker.invalid" }, { sha: laterSha }, { license: "MIT" }]) {
    const fixture = registryFixture(); fixture.values.set(RELEASE_IMAGES.app, fixtureImage(options));
    await assert.rejects(prepareRelease(context, fixture.registry), (error) => ["INVALID_PLATFORM", "IMAGE_IDENTITY_MISMATCH"].includes(error.code));
    assert.equal(fixture.writes.length, 0);
  }
});

test("registry blob redirects strip authentication and refuse arbitrary hosts", async () => {
  const fixture = registryFixture(); let blobRequest;
  const fetcher = async (url, init) => {
    if (new URL(url).hostname === "pkg-containers.githubusercontent.com") {
      blobRequest = init;
      return new Response(fixture.values.get(RELEASE_IMAGES.app).config);
    }
    if (new URL(url).pathname.includes("/blobs/")) return new Response(null, { status: 307, headers: { location: "https://pkg-containers.githubusercontent.com/ghcr1/blobs/config?signature=fixture-only" } });
    return fixture.fetcher(url, init);
  };
  const registry = new GhcrRegistry({ actor: "maintainer", token: "test-job-token", fetcher });
  assert.equal((await registry.resolve(RELEASE_IMAGES.app, sha)).digest, fixture.expected().app);
  assert.equal(new Headers(blobRequest.headers).get("Authorization"), null);
  const unsafe = new GhcrRegistry({ fetcher: async (url) => new URL(url).pathname === "/token" ? json({ token: "token" })
    : new URL(url).pathname.includes("/blobs/") ? new Response(null, { status: 307, headers: { location: "https://untrusted.invalid/config" } })
      : new Response(fixture.values.get(RELEASE_IMAGES.app).manifest) });
  await assert.rejects(unsafe.resolve(RELEASE_IMAGES.app, sha), { code: "REGISTRY_REDIRECT" });
});

test("registry metadata reads are bounded for both declared and streamed content", async () => {
  const declared = new GhcrRegistry({ fetcher: async () => new Response("{}", { headers: { "content-length": "3000000" } }) });
  await assert.rejects(declared.resolve(RELEASE_IMAGES.app, sha), { code: "REGISTRY_RESPONSE_SIZE" });
  const streamed = new GhcrRegistry({ fetcher: async () => new Response("x".repeat(2 * 1024 * 1024 + 1)) });
  await assert.rejects(streamed.resolve(RELEASE_IMAGES.app, sha), { code: "REGISTRY_RESPONSE_SIZE" });
});

test("OCI indexes may contain one amd64 image and an attestation, not another runtime architecture", async () => {
  const fixture = registryFixture(), value = fixture.values.get(RELEASE_IMAGES.app);
  const runtime = { digest: value.digest, platform: { os: "linux", architecture: "amd64" } };
  const attestation = { digest: `sha256:${"c".repeat(64)}`, platform: { os: "unknown", architecture: "unknown" }, annotations: { "vnd.docker.reference.type": "attestation-manifest" } };
  value.index = bytes({ schemaVersion: 2, mediaType: "application/vnd.oci.image.index.v1+json", manifests: [runtime, attestation] });
  assert.equal((await prepareRelease(context, fixture.registry)).images.app.digest, digest(value.index));
  value.index = bytes({ schemaVersion: 2, mediaType: "application/vnd.oci.image.index.v1+json", manifests: [runtime, { ...runtime, platform: { os: "linux", architecture: "arm64" } }] });
  await assert.rejects(prepareRelease(context, fixture.registry), { code: "INVALID_PLATFORM" });
});

test("both identities and anonymous manifests must verify before any latest write", async () => {
  const fixture = registryFixture(), reports = [];
  const state = await finishRelease(context, { ...fixture, expected: fixture.expected(), mainSha: async () => sha, report: (value) => reports.push(structuredClone(value)) });
  assert.equal(state.status, "published"); assert.equal(state.anonymousAccess, true);
  assert.equal(state.images.length, 2); assert.equal(fixture.writes.length, 2);
  assert.deepEqual(fixture.writes.map((write) => write.digest), Object.values(fixture.expected()));
  assert.equal(fixture.tokens.filter((token) => !token.authenticated).length, 2);
  assert(fixture.tokens.filter((token) => !token.authenticated).every((token) => token.scope.endsWith(":pull")));
  assert(!JSON.stringify(reports).includes("test-job-token"));
  const firstPut = fixture.requests.findIndex((request) => request.method === "PUT");
  assert.equal(fixture.requests.slice(0, firstPut).filter((request) => request.headers.get("Authorization") === "Bearer anonymous-registry-token" && request.url.pathname.includes("/blobs/")).length, 2);
});

test("private first-publication gives package settings instructions and preserves both aliases", async () => {
  const fixture = registryFixture({ privateImages: [RELEASE_IMAGES.worker] }), reports = [];
  await assert.rejects(finishRelease(context, { ...fixture, expected: fixture.expected(), mainSha: async () => sha, report: (value) => reports.push(value) }), (error) => error.code === "PUBLIC_ACCESS_REQUIRED" && error.message.includes("narra-image-worker/settings") && error.message.includes("Public"));
  assert.equal(fixture.writes.length, 0); assert.equal(reports[0].status, "failed");
  assert.equal(reports[0].images.length, 2);
});

test("an anonymous registry outage is not mislabeled as a package visibility change", async () => {
  const fixture = registryFixture();
  const anonymous = { resolve: async () => { throw new ImageReleaseError("REGISTRY_HTTP_ERROR", "Registry unavailable", 503); } };
  await assert.rejects(finishRelease(context, { ...fixture, anonymous, expected: fixture.expected(), mainSha: async () => sha }), { code: "REGISTRY_HTTP_ERROR" });
  assert.equal(fixture.writes.length, 0);
});

test("missing or mutated fixed tags and malformed expected digests cannot reach promotion", async () => {
  for (const mode of ["missing", "mutated", "malformed"]) {
    const fixture = registryFixture(), expected = fixture.expected();
    if (mode === "missing") fixture.values.delete(RELEASE_IMAGES.worker);
    if (mode === "mutated") fixture.values.set(RELEASE_IMAGES.worker, fixtureImage({ sha: laterSha }));
    if (mode === "malformed") expected.worker = "arbitrary-tag";
    await assert.rejects(finishRelease(context, { ...fixture, expected, mainSha: async () => sha }));
    assert.equal(fixture.writes.length, 0);
  }
});

test("a superseded main run skips aliases and a mid-promotion change reports partial state", async () => {
  const fixture = registryFixture();
  const state = await finishRelease(context, { ...fixture, expected: fixture.expected(), mainSha: async () => laterSha });
  assert.equal(state.status, "stale-main-skipped"); assert.equal(fixture.writes.length, 0);
  let queries = 0, failure;
  await assert.rejects(finishRelease(context, { ...fixture, expected: fixture.expected(), mainSha: async () => ++queries < 3 ? sha : laterSha, report: (value) => { failure = value; } }), { code: "STALE_MAIN" });
  assert.equal(fixture.writes.length, 1); assert.equal(failure.status, "failed"); assert.deepEqual(failure.promoted, [RELEASE_IMAGES.app]);
});

test("a second alias failure is not hidden or rolled back destructively", async () => {
  const fixture = registryFixture({ failSecondPut: true }); let failure;
  await assert.rejects(finishRelease(context, { ...fixture, expected: fixture.expected(), mainSha: async () => sha, report: (value) => { failure = value; } }), { code: "REGISTRY_HTTP_ERROR" });
  assert.deepEqual(failure.promoted, [RELEASE_IMAGES.app]); assert.equal(fixture.writes.length, 2);
  assert(fixture.requests.every((request) => request.method !== "DELETE"));
});

test("GitHub main lookup is fixed to the repository, validates SHA and never follows redirects", async () => {
  let request;
  assert.equal(await currentMainSha("test-only", async (url, init) => { request = { url, init }; return json({ object: { sha } }); }), sha);
  assert.equal(request.url, `https://api.github.com/repos/${RELEASE_REPOSITORY}/git/ref/heads/main`);
  assert.equal(request.init.redirect, "manual");
  await assert.rejects(currentMainSha("test-only", async () => json({ object: { sha: "main" } })), { code: "INVALID_SOURCE" });
});

test("only the read-only E2E job builds the two fixed candidates, then hands off tested archives on trusted pushes", async () => {
  const workflow = await readFile(new URL("../../.github/workflows/verify.yml", import.meta.url), "utf8");
  const e2e = workflow.split("  verify-e2e:")[1].split("  publish-images:")[0];
  assert.doesNotMatch(e2e, /packages:|secrets\.|docker login|docker push|target:|push: true/);
  assert.doesNotMatch(e2e, /uses: (?!\S+@[a-f0-9]{40}\s)/);
  assert.deepEqual(e2e.match(/docker pull .+/g), ["docker pull postgres:17-alpine"]);
  assert(e2e.includes('DOCKER_BUILD_RECORD_UPLOAD: "false"'));
  assert(e2e.includes("docker/setup-buildx-action@8d2750c68a42422c14e847fe6c8ac0403b4cbd6f"));
  const builds = e2e.split("uses: docker/build-push-action@10e90e3645eae34f1e60eeb005ba3a3d33f178e8").slice(1);
  assert.equal(builds.length, 2);
  for (const [index, name] of ["app", "worker"].entries()) {
    const step = builds[index].split("      - name:")[0];
    for (const field of [
      `file: ${name === "app" ? "Dockerfile" : "worker/Dockerfile"}`, "platforms: linux/amd64", "provenance: false", "sbom: false", "push: false",
      "tags: " + RELEASE_IMAGES[name] + ":sha-${{ github.sha }}", "outputs: type=docker,dest=${{ runner.temp }}/" + name + ".tar",
      `org.opencontainers.image.source=${RELEASE_SOURCE}`, "org.opencontainers.image.revision=${{ github.sha }}", `org.opencontainers.image.licenses=${RELEASE_LICENSE}`,
      `cache-from: type=gha,scope=narra-image-${name}-amd64`, `cache-to: type=gha,mode=max,scope=narra-image-${name}-amd64`,
    ]) assert(step.includes(field), field);
    assert(e2e.includes(name + "_sha256: ${{ steps.candidates.outputs." + name + "_sha256 }}"));
    assert(e2e.includes("E2E_" + name.toUpperCase() + "_IMAGE: ${{ steps.candidates.outputs." + name + "_image }}"));
    assert(e2e.includes("E2E_EXPECTED_" + name.toUpperCase() + "_ID: ${{ steps.candidates.outputs." + name + "_id }}"));
  }
  assert.match(e2e, /publish-images\.mjs candidates[\s\S]+run: node scripts\/verify-e2e-parallel\.mjs[\s\S]+E2E_SKIP_BUILD: "1"[\s\S]+id: upload/);
  assert(e2e.includes("artifact_id: ${{ steps.upload.outputs.artifact-id }}"));
  const upload = e2e.split("id: upload")[1];
  for (const field of [
    "github.event_name == 'push'", "github.ref == 'refs/heads/main'", "github.repository == '0401lucky/narra-image'",
    "actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9", "tested-images-${{ github.run_id }}-${{ github.run_attempt }}",
    "${{ runner.temp }}/app.tar", "${{ runner.temp }}/worker.tar", "if-no-files-found: error", "retention-days: 1", "compression-level: 0",
  ]) assert(upload.includes(field), field);
});

test("workflow publication uses all verification jobs, trusted refs, minimal permissions and immutable tags", async () => {
  const workflow = await readFile(new URL("../../.github/workflows/verify.yml", import.meta.url), "utf8");
  assert.match(workflow, /permissions:\s*\n  contents: read\s*\n\s*jobs:/);
  const [publish, sign] = workflow.split("  publish-images:")[1].split("\n  sign-app:");
  assert(publish && sign);
  for (const expected of ["needs: [verify-ci, verify-migrations, verify-e2e]", "github.event_name == 'push'", "github.ref == 'refs/heads/main'", "github.repository == '0401lucky/narra-image'", "packages: write", "cancel-in-progress: false", "ref: ${{ github.sha }}", "persist-credentials: false"]) assert(publish.includes(expected), expected);
  assert.doesNotMatch(workflow, /pull_request_target|workflow_run|always\(\)|continue-on-error/);
  assert.equal(workflow.match(/packages: write/g).length, 2);
  assert.equal(workflow.match(/id-token: write/g).length, 1);
  for (const field of [
    "needs: publish-images", "github.event_name == 'push'", "github.ref == 'refs/heads/main'",
    "github.repository == '0401lucky/narra-image'", "packages: write", "id-token: write",
    "needs.publish-images.outputs.app_digest", "sha256sum -c -", "narra-image-app@$DIGEST",
    'cosign sign --yes "$image"', "--certificate-github-workflow-sha", "--certificate-github-workflow-trigger push",
  ]) assert(sign.includes(field), field);
  assert.doesNotMatch(sign, /checkout|:latest|contents: write/);
  assert.match(sign, /uses: docker\/login-action@[a-f0-9]{40}/);
  assert.match(publish, /app_digest: \$\{\{ steps.push.outputs.app_digest \|\| steps.release.outputs.app_digest \}\}/);
  assert.doesNotMatch(publish, /:latest|buildx|build-push-action|docker build|run-id:|github-token:|pattern:/);
  assert.equal(publish.match(/uses: [^\n]+@[a-f0-9]{40}/g).length, 4);
  assert(publish.includes("RELEASE_GATE_RESULTS: ${{ toJSON(needs) }}"));
  const steps = publish.split("      - name:").slice(1);
  const commands = ["publish-images.mjs prepare", "ARTIFACT_ID:", "actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333", "publish-images.mjs verify", "docker/login-action@c94ce9fb468520275223c153574b00df6fe4bcc9", "publish-images.mjs push", "publish-images.mjs finish"];
  let previous = -1;
  for (const command of commands) {
    const index = steps.findIndex((step) => step.includes(command));
    assert(index > previous, command);
    previous = index;
    const conditional = steps[index].includes("if: steps.release.outputs.app_build == 'true' || steps.release.outputs.worker_build == 'true'");
    assert.equal(conditional, !command.endsWith("prepare") && !command.endsWith("finish"), command);
  }
  for (const field of [
    '[[ "$ARTIFACT_ID" =~ ^[1-9][0-9]*$ ]]', "artifact-ids: ${{ needs.verify-e2e.outputs.artifact_id }}", "merge-multiple: true",
    "RELEASE_PREPARED: ${{ toJSON(steps.release.outputs) }}", "RELEASE_VERIFIED: ${{ toJSON(steps.verified.outputs) }}",
    "APP_EXPECTED_DIGEST: ${{ steps.push.outputs.app_digest || steps.release.outputs.app_digest }}",
    "WORKER_EXPECTED_DIGEST: ${{ steps.push.outputs.worker_digest || steps.release.outputs.worker_digest }}",
  ]) assert(publish.includes(field), field);
});

test("image-only overlay removes inherited builds, requires explicit images and retains base topology", async () => {
  const overlay = await readFile(new URL("../../docker-compose.images.yml", import.meta.url), "utf8");
  assert.equal((overlay.match(/build: !reset null/g) ?? []).length, 2);
  assert.equal((overlay.match(/\$\{APP_IMAGE:\?/g) ?? []).length, 2);
  assert.equal((overlay.match(/\$\{WORKER_IMAGE:\?/g) ?? []).length, 1);
  assert(!/volumes:|environment:|ports:|command:|depends_on:/.test(overlay));
});

test("both public runtime images retain the application and third-party license notices", async () => {
  const app = await readFile(new URL("../../Dockerfile", import.meta.url), "utf8");
  const worker = await readFile(new URL("../../worker/Dockerfile", import.meta.url), "utf8");
  assert.match(app.split("FROM base AS runner")[1], /COPY LICENSE THIRD_PARTY_NOTICES\.md prisma\.config\.ts \.\//);
  assert.match(worker.split("WORKDIR /app")[1], /COPY LICENSE THIRD_PARTY_NOTICES\.md \.\//);
});
