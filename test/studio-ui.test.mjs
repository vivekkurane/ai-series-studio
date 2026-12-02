// Phase 1 UI checks: the studio exposes the storyboard features, and the server routes that back them are safe.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { library } from "../lib/library.mjs";

const read = (f) => readFileSync(join(import.meta.dirname, "..", f), "utf8");

test("the studio has a Storyboard page, a mode switch, a usage card and the library badge", () => {
  const html = read("lib/studio.html");
  for (const part of ['data-p="storyboard"', 'id="p-storyboard"', 'id="sb-card"', 'id="usage-card"', "toggleSb(", "regen(", "badge-sb", "Regenerate this scene"]) {
    assert.ok(html.includes(part), `studio.html contains ${part}`);
  }
  const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
  assert.doesNotThrow(() => new Function(script), "the studio script is valid JavaScript");
});

test("the pipeline graph has a storyboard node between the style and video steps", () => {
  const g = read("lib/dashboard.html");
  assert.match(g, /\{id:"storyboard"/);
  assert.match(g, /\["style","storyboard"\],\["storyboard","video"\]/);
  assert.ok(!/\["style","video"\]/.test(g), "the old direct style to video edge is gone");
  assert.match(g, /"style","storyboard","video"/, "the step is part of the tracked pipeline");
});

test("the storyboard routes validate their input and only the visual engine is spawned", () => {
  const s = read("lib/dashboard.mjs");
  assert.match(s, /\/\^e\\d\+\$\/\.test\(ep/, "episode ids are checked against a strict pattern");
  assert.match(s, /scene-\\d\{3\}/, "scene ids are checked against a strict pattern");
  assert.match(s, /enabled must be true or false/);
  assert.match(s, /"--scene", scene, "--force"/);
  assert.ok(!/\bshell:\s*true/.test(s.slice(s.indexOf("regenerateScene"), s.indexOf("regenerateScene") + 600)), "no shell is used to start the regeneration");
});

test("the mode switch edits only the enabled value in config.json", () => {
  const s = read("lib/dashboard.mjs");
  assert.match(s, /text\.replace\(re, `\$1\$\{on\}`\)/, "a targeted replace, not a rewrite of the whole file");
});

test("the video library lists finished videos only, never intermediate files", () => {
  const l = library();
  assert.ok(l.videos.every((v) => !/^(joined|video|audio|scene-)/.test(v.id)), "no intermediate files");
  assert.ok(l.videos.every((v) => ["standard", "storyboard"].includes(v.variant)));
  assert.ok(l.videos.filter((v) => v.variant === "storyboard").every((v) => /^e\d+-/.test(v.id)));
});
