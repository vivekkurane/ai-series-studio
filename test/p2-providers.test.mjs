import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { ImageProvider, getImageProvider } from "../video-engine/scripts/providers/image/image-provider.mjs";
import { LocalSdProvider } from "../video-engine/scripts/providers/image/local-sd-provider.mjs";
import { CloudImageProvider, ADAPTERS } from "../video-engine/scripts/providers/image/cloud-provider.mjs";
import { createProviderManager, withDefaults } from "../video-engine/scripts/providers/image/provider-manager.mjs";
import { createLedger } from "../video-engine/scripts/providers/usage.mjs";
import { tmp } from "./helpers.mjs";
import { hwNone, hwGood, hw4gb, fakeSdServer, fakeCloud } from "./p2-helpers.mjs";

const req = (dir, extra = {}) => ({ prompt: "a quiet street at dawn, cinematic", negativePrompt: "text", width: 1080, height: 1920, seed: 3, outFile: join(dir, "out.png"), ...extra });

test("every provider exposes the full interface", async () => {
  for (const name of ["mock", "local"]) {
    const p = await getImageProvider(name);
    assert.ok(p instanceof ImageProvider);
    for (const m of ["generateImage", "generateImageWithReference", "checkAvailability", "estimateCost", "getProviderInfo", "validateRequest"]) assert.equal(typeof p[m], "function", `${name}.${m}`);
    const info = p.getProviderInfo();
    for (const k of ["name", "model", "isAI", "isMock", "supportsReferences", "estimatedCostUSD"]) assert.ok(k in info, `${name} info has ${k}`);
    assert.deepEqual(await p.checkAvailability(), { available: true, reason: "" });
    assert.equal(p.estimateCost(), 0);
  }
});

test("a mock image is never presented as AI, and the result describes itself fully", async () => {
  const dir = tmp("pm"), p = await getImageProvider("mock");
  assert.equal(p.isMock, true); assert.equal(p.isAI, false);
  const r = await p.generateImage(req(dir));
  assert.equal(r.ok, true); assert.equal(r.status, "success");
  assert.equal(r.provider, "mock"); assert.equal(r.isMock, true); assert.equal(r.isAI, false);
  assert.deepEqual([r.width, r.height], [1080, 1920]);
  for (const k of ["model", "generatedAt", "settings", "referenceAssetIds", "estimatedCostUSD", "file"]) assert.ok(k in r, `result has ${k}`);
  assert.ok(existsSync(r.file));
});

test("the procedural provider is local, free and not AI", async () => {
  const p = await getImageProvider("local");
  assert.equal(p.isAI, false); assert.equal(p.isLocal, true); assert.equal(p.estimateCost(), 0);
});

test("request validation reports exactly what is wrong", async () => {
  const p = new LocalSdProvider({ fetchImpl: fakeSdServer().fetchImpl });
  const bad = p.validateRequest({ width: 0, height: 1920, prompt: "  " });
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.some((e) => e.includes("width and height")) && bad.errors.some((e) => e.includes("prompt")) && bad.errors.some((e) => e.includes("outFile")));
  const r = await p.generateImage({ width: 0, height: 10 });
  assert.equal(r.status, "failed"); assert.match(r.error, /width and height/);
});

test("a provider that cannot use references says so instead of pretending", async () => {
  const dir = tmp("ref"), mock = await getImageProvider("mock");
  const refFile = (await mock.generateImage(req(dir, { outFile: join(dir, "ref.png") }))).file;
  const r = await mock.generateImageWithReference(req(dir, { referenceFiles: [refFile], referenceAssetIds: ["asset-1"] }));
  assert.equal(r.ok, true);
  assert.ok(r.limitations.some((l) => /cannot condition on reference/.test(l)), "limitation reported");
  assert.deepEqual(r.referenceAssetIds, ["asset-1"]);
});

test("local-sd: no server means 'unavailable' with a reason, never a crash", async () => {
  const p = new LocalSdProvider({ fetchImpl: fakeSdServer({ up: false }).fetchImpl });
  const a = await p.checkAvailability();
  assert.equal(a.available, false); assert.match(a.reason, /no Stable Diffusion server answered/);
});

test("local-sd: detects a running server and whether the requested model is installed", async () => {
  const up = fakeSdServer();
  assert.equal((await new LocalSdProvider({ fetchImpl: up.fetchImpl }).checkAvailability()).available, true);
  assert.equal((await new LocalSdProvider({ fetchImpl: up.fetchImpl, model: "animagine" }).checkAvailability()).available, true);
  const missing = await new LocalSdProvider({ fetchImpl: up.fetchImpl, model: "juggernaut-xl" }).checkAvailability();
  assert.equal(missing.available, false); assert.match(missing.reason, /not installed/);
});

test("local-sd: generates, uses img2img when given a reference, and reports its limits", async () => {
  const dir = tmp("lsd"), srv = fakeSdServer(), p = new LocalSdProvider({ fetchImpl: srv.fetchImpl });
  assert.equal(p.estimateCost(), 0); assert.equal(p.isLocal, true);
  const a = await p.generateImage(req(dir));
  assert.equal(a.ok, true); assert.ok(srv.calls.some((c) => c.url.endsWith("/txt2img")));
  const b = await p.generateImageWithReference(req(dir, { outFile: join(dir, "b.png"), referenceFiles: [a.file] }));
  assert.equal(b.ok, true); assert.ok(srv.calls.some((c) => c.url.endsWith("/img2img")));
  assert.match(p.getProviderInfo().referenceMode, /weak/);
});

test("cloud is off by default, needs its token, and never pings the network to check", async () => {
  const net = fakeCloud();
  const off = new CloudImageProvider({ fetchImpl: net.fetchImpl });
  assert.match((await off.checkAvailability()).reason, /cloud generation is off/);
  const noToken = new CloudImageProvider({ provider: "huggingface", enabled: true, env: {}, fetchImpl: net.fetchImpl });
  assert.match((await noToken.checkAvailability()).reason, /HF_TOKEN is not set/);
  const ok = new CloudImageProvider({ provider: "huggingface", enabled: true, env: { HF_TOKEN: "test-token" }, fetchImpl: net.fetchImpl });
  assert.equal((await ok.checkAvailability()).available, true);
  assert.equal(net.calls.length, 0, "checking availability made no network call");
  assert.equal(ok.getProviderInfo().sendsPromptsToThirdParty, true);
});

test("cloud: a disabled provider refuses to send anything; an enabled one saves a real PNG", async () => {
  const dir = tmp("cl"), net = fakeCloud();
  const off = await new CloudImageProvider({ fetchImpl: net.fetchImpl }).generateImage(req(dir));
  assert.equal(off.status, "failed"); assert.equal(net.calls.length, 0);
  const p = new CloudImageProvider({ enabled: true, fetchImpl: net.fetchImpl });
  const r = await p.generateImage(req(dir, { outFile: join(dir, "c.png") }));
  assert.equal(r.ok, true); assert.equal(r.estimatedCostUSD, 0); assert.equal(net.calls.length, 1);
  assert.match(net.calls[0].url, /^https:\/\/image\.pollinations\.ai\//);
  const html = await new CloudImageProvider({ enabled: true, fetchImpl: fakeCloud({ contentType: "text/html" }).fetchImpl }).generateImage(req(dir, { outFile: join(dir, "d.png") }));
  assert.equal(html.status, "failed"); assert.match(html.error, /did not return an image/);
  const limited = await new CloudImageProvider({ enabled: true, fetchImpl: fakeCloud({ status: 429 }).fetchImpl }).generateImage(req(dir, { outFile: join(dir, "e.png") }));
  assert.equal(limited.retryable, true);
});

test("no API key or paid service is hard-coded", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../video-engine/scripts/providers/image/cloud-provider.mjs", import.meta.url), "utf8");
  assert.ok(!/(sk-|hf_[A-Za-z0-9]{10,}|AIza)/.test(src), "no key-like strings");
  assert.ok(Object.values(ADAPTERS).every((a) => a.costPerImageUSD === 0), "only free adapters are built in");
});

// ---------- provider selection ----------
const mgr = (config, hardware, extra = {}) => createProviderManager({ config, hardware, ...extra });

test("selection: nothing configured means no provider and an honest procedural fallback", async () => {
  const s = await mgr({}, hwNone).select();
  assert.equal(s.provider, null); assert.equal(s.fallback, "procedural");
  assert.ok(s.skipped.some((x) => x.id === "local-sd") && s.skipped.some((x) => x.id === "cloud"));
});

test("selection: a local server that answers is NOT used when the hardware cannot run models (unless forced)", async () => {
  const srv = fakeSdServer();
  const m = await mgr({ local: { enabled: true } }, hwNone, { fetchImpl: srv.fetchImpl }).select();
  assert.equal(m.provider, null);
  assert.match(m.skipped.find((x) => x.id === "local-sd").reason, /not realistic|No suitable GPU|set local\.forceLocal/);
  const forced = await mgr({ local: { enabled: true, forceLocal: true } }, hwNone, { fetchImpl: srv.fetchImpl }).select();
  assert.equal(forced.id, "local-sd");
});

test("selection: a capable GPU plus a running server picks local, ahead of cloud", async () => {
  const srv = fakeSdServer();
  const s = await mgr({ local: { enabled: true }, cloud: { enabled: true } }, hwGood, { fetchImpl: srv.fetchImpl }).select();
  assert.equal(s.id, "local-sd");
  const small = await mgr({ local: { enabled: true } }, hw4gb, { fetchImpl: srv.fetchImpl }).select();
  assert.equal(small.id, "local-sd", "4 GB VRAM can run SD 1.5 class models");
});

test("selection: a missing local model falls through to cloud, and the reason is kept", async () => {
  const srv = fakeSdServer(), net = fakeCloud();
  const s = await mgr({ local: { enabled: true, model: "not-installed" }, cloud: { enabled: true } }, hwGood, { fetchImpl: async (u, i) => (String(u).includes("127.0.0.1") ? srv.fetchImpl(u, i) : net.fetchImpl(u, i)) }).select();
  assert.equal(s.id, "cloud");
  assert.match(s.skipped.find((x) => x.id === "local-sd").reason, /not installed/);
});

test("selection: mock is used only when explicitly allowed, and only as the last resort", async () => {
  assert.equal((await mgr({ allowMock: false }, hwNone).select()).provider, null);
  const s = await mgr({ allowMock: true }, hwNone).select();
  assert.equal(s.id, "mock"); assert.equal(s.provider.isAI, false);
  const withCloud = await mgr({ allowMock: true, cloud: { enabled: true } }, hwNone, { fetchImpl: fakeCloud().fetchImpl }).select();
  assert.equal(withCloud.id, "cloud", "a real provider always beats the mock");
});

test("selection: prefers a provider that can use reference images, and flags the limit when none can", async () => {
  const srv = fakeSdServer(), net = fakeCloud();
  const f = async (u, i) => (String(u).includes("127.0.0.1") ? srv.fetchImpl(u, i) : net.fetchImpl(u, i));
  const a = await mgr({ local: { enabled: true }, cloud: { enabled: true } }, hwGood, { fetchImpl: f }).select({ needReference: true });
  assert.equal(a.id, "local-sd");
  const b = await mgr({ cloud: { enabled: true } }, hwNone, { fetchImpl: f }).select({ needReference: true });
  assert.equal(b.id, "cloud"); assert.equal(b.referenceLimited, true);
});

test("spending guard: a provider that could cost money is blocked without an approved budget", async () => {
  class Paid extends ImageProvider { get name() { return "paid"; } get estimatedCostUSD() { return 0.04; } async render(r) { throw new Error("should not be called: " + r.outFile); } }
  const dir = tmp("paid"), m = mgr({ cloud: { enabled: true } }, hwNone), p = new Paid();
  const blocked = await m.generate(p, req(dir));
  assert.equal(blocked.blocked, true); assert.match(blocked.error, /above the approved limit/);
  const ledger = createLedger(join(dir, "u.json"));
  const capped = mgr({ cloud: { enabled: true, maxCostPerImageUSD: 0.05, monthlyBudgetUSD: 0.03 } }, hwNone, { ledger });
  assert.match((await capped.generate(p, req(dir))).error, /monthly budget/);
});

test("retries are limited, only for retryable errors, and concurrency never exceeds the setting", async () => {
  const dir = tmp("rt");
  let calls = 0;
  class Flaky extends ImageProvider { get name() { return "flaky"; } async render() { calls++; throw Object.assign(new Error("busy"), { retryable: true }); } }
  const m0 = mgr({ maxRetries: 0 }, hwNone);
  const r0 = await m0.generate(new Flaky(), req(dir));
  assert.equal(r0.ok, false); assert.equal(calls, 1, "no retry when maxRetries is 0");
  calls = 0;
  assert.equal(withDefaults({ maxRetries: 99 }).maxRetries, 99);
  const m = mgr({ maxRetries: 99 }, hwNone); // asked for 99, hard-capped at 2 retries
  const r = await m.generate(new Flaky(), req(dir));
  assert.equal(calls, 3); assert.equal(r.attempts, 3);

  let active = 0, peak = 0;
  class Slow extends ImageProvider { get name() { return "slow"; } async render(r) { active++; peak = Math.max(peak, active); await new Promise((x) => setTimeout(x, 25)); active--; await (await getImageProvider("local")).render({ ...r, width: 64, height: 64 }); } }
  const one = mgr({ maxConcurrent: 1 }, hwNone), slow = new Slow();
  await Promise.all([1, 2, 3].map((i) => one.generate(slow, req(dir, { outFile: join(dir, `s${i}.png`), width: 64, height: 64 }))));
  assert.equal(peak, 1);
});
