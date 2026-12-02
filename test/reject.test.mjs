// Rejecting a video: it is never uploaded, and approving it again reverses the decision.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { DATA } from "../lib/store.mjs";
import { rejectLocal, approveLocal, isRejected, checkApproval } from "../lib/telegram.mjs";

const EP = "e9998", file = join(DATA, "approvals", EP + ".txt");
const clean = () => rmSync(file, { force: true });

test("a rejected episode is reported as rejected and keeps the reason", async () => {
  clean();
  try {
    rejectLocal(EP, "voice is too fast");
    assert.equal(isRejected(EP), true);
    assert.equal(await checkApproval(EP), "rejected");
    assert.match(readFileSync(file, "utf8"), /^REJECTED .*\nvoice is too fast/);
  } finally { clean(); }
});

test("approving a rejected episode reverses it", async () => {
  try {
    rejectLocal(EP, "x"); approveLocal(EP);
    assert.equal(isRejected(EP), false);
    assert.equal(await checkApproval(EP), "ok");
  } finally { clean(); }
  assert.ok(!existsSync(file));
});

test("the studio has Reject buttons, a Rejected filter and a route that refuses uploaded videos", () => {
  const html = readFileSync(join(import.meta.dirname, "..", "lib/studio.html"), "utf8");
  for (const p of ["reject(", "/api/reject", "'rejected'", "Approve anyway"]) assert.ok(html.includes(p), p);
  assert.doesNotThrow(() => new Function(html.match(/<script>([\s\S]*)<\/script>/)[1]));
  const srv = readFileSync(join(import.meta.dirname, "..", "lib/dashboard.mjs"), "utf8");
  assert.match(srv, /already uploaded to YouTube/);
});
