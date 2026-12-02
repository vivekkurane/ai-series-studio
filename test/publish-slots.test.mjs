// Publish slots can be edited from the studio: input is validated before anything is written.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanSlots } from "../lib/dashboard.mjs";

test("slots are normalised, de-duplicated and sorted", () => {
  assert.deepEqual(cleanSlots(["18:00", "7:30", "09:00", "07:30"]), ["07:30", "09:00", "18:00"]);
});

test("bad times and empty or oversized lists are rejected", () => {
  for (const bad of [["25:00"], ["12:60"], ["noon"], [""], ["7"]]) assert.throws(() => cleanSlots(bad), /not a valid time/);
  assert.throws(() => cleanSlots([]), /at least one/);
  assert.throws(() => cleanSlots("07:30"), /list of times/);
  assert.throws(() => cleanSlots(Array.from({ length: 13 }, (_, i) => `${String(i).padStart(2, "0")}:15`)), /at most 12/);
});

test("the Schedule page can edit, add, remove and save slots", () => {
  const html = readFileSync(join(import.meta.dirname, "..", "lib/studio.html"), "utf8");
  for (const part of ["addSlot(", "removeSlot(", "editSlot(", "saveSlots(", "/api/config/slots"]) assert.ok(html.includes(part), part);
  assert.doesNotThrow(() => new Function(html.match(/<script>([\s\S]*)<\/script>/)[1]));
});
