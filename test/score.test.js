import assert from "node:assert/strict";
import { test } from "node:test";

import { compositeWarnings, scoreGrid } from "../composite_audit.js";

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

test("warns about a detached piece with its location", () => {
  assert.deepEqual(compositeWarnings([
    "AAA...",
    "ABA...",
    "AAA..A",
  ]), ["Detached piece: 1 px at x 5, y 2, not connected to the main shape. Confirm it is intended or connect it."]);
});

test("warns about an enclosed gap with its location", () => {
  assert.deepEqual(compositeWarnings([
    "AAAA",
    "A..A",
    "AAAA",
  ]), ["Enclosed transparent gap: 2 px at x 1-2, y 1, surrounded by the sprite. Confirm it is intended or fill it."]);
});

test("a clean sprite or an omitted grid has no warnings", () => {
  assert.deepEqual(compositeWarnings(["AA", "AA"]), []);
  assert.deepEqual(compositeWarnings(null), []);
});

test("caps the number of warnings", () => {
  const warnings = compositeWarnings(["A.A.A.A.A.A.A.A.A.A.A.A.A"]);
  assert.equal(warnings.length, 11);
  assert.equal(warnings.at(-1), "2 more warnings not shown.");
});
