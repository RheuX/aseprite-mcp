import assert from "node:assert/strict";
import { test } from "node:test";

import { scoreGrid } from "../eval/score_sprite.js";

test("clean outlined square has no defects", () => {
  const score = scoreGrid([
    "AAAA",
    "ABBA",
    "ABBA",
    "AAAA",
  ]);
  assert.equal(score.components, 1);
  assert.equal(score.stray_pixels, 0);
  assert.equal(score.holes, 0);
  assert.equal(score.outline_symbol, "A");
  assert.equal(score.outline_gaps, 0);
});

test("counts a detached stray pixel", () => {
  const score = scoreGrid([
    "AAA...",
    "ABA...",
    "AAA..A",
  ]);
  assert.equal(score.components, 2);
  assert.equal(score.stray_pixels, 1);
});

test("diagonal touch is still one component", () => {
  const score = scoreGrid([
    "A.",
    ".A",
  ]);
  assert.equal(score.components, 1);
});

test("counts an enclosed transparent gap but not open background", () => {
  const score = scoreGrid([
    "......",
    ".AAAA.",
    ".A..A.",
    ".AAAA.",
    "......",
  ]);
  assert.equal(score.holes, 1);
  assert.equal(score.hole_pixels, 2);
});

test("a gap open to the edge is not a hole", () => {
  const score = scoreGrid([
    "AAAA",
    "A..A",
    "A...",
    "AAAA",
  ]);
  assert.equal(score.holes, 0);
});

test("counts fill pixels exposed where the outline is broken", () => {
  const score = scoreGrid([
    "AAAA",
    "ABB.",
    "ABBA",
    "AAAA",
  ]);
  assert.equal(score.outline_symbol, "A");
  assert.equal(score.outline_gaps, 1);
});

test("handles multi-byte legend symbols as single pixels", () => {
  const score = scoreGrid(["", ""]);
  assert.equal(score.width, 2);
  assert.equal(score.opaque_pixels, 4);
});

test("rejects an omitted grid", () => {
  assert.throws(() => scoreGrid(null), /too large/);
});
