import assert from "node:assert/strict";
import { mkdtemp, rm, stat, symlink } from "node:fs/promises";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { tmpdir } from "node:os";

import * as server from "../server.js";

const { validateCreateSpriteInput, validateDrawPixelsInput } = server;
const testSpritePath = join(tmpdir(), "aseprite-mcp-test.aseprite");
const runIntegrationTests = Boolean(process.env.ASEPRITE_PATH);

if (runIntegrationTests) {
  before(async () => {
    await server.createSprite({ width: 16, height: 16, output_path: testSpritePath });
    await server.drawPixels({
      input_path: testSpritePath,
      layer_name: "Artwork",
      pixels: [{ x: 7, y: 3, color: "#FF2A2A" }],
    });
  });

  after(async () => {
    await rm(testSpritePath, { force: true });
  });
}

test("prefers ASEPRITE_PATH over automatic Aseprite locations", () => {
  assert.equal(typeof server.resolveAsepriteExecutable, "function");
  assert.equal(
    server.resolveAsepriteExecutable({ ASEPRITE_PATH: "/custom/Aseprite" }),
    "/custom/Aseprite",
  );
});

test("validates a 16 by 16 aseprite output request", () => {
  const result = validateCreateSpriteInput({
    width: 16,
    height: 16,
    output_path: testSpritePath,
  });

  assert.equal(result.width, 16);
  assert.equal(result.height, 16);
  assert.equal(result.outputPath, testSpritePath);
});

test("rejects non-positive dimensions", () => {
  assert.throws(
    () => validateCreateSpriteInput({ width: 0, height: 16, output_path: "/tmp/a.aseprite" }),
    /width must be an integer between 1 and 16384/,
  );
});

test("rejects output paths without the .aseprite extension", () => {
  assert.throws(
    () => validateCreateSpriteInput({ width: 16, height: 16, output_path: "/tmp/a.png" }),
    /output_path must end with .aseprite/,
  );
});

test("validates structured pixel colors for drawing", () => {
  const result = validateDrawPixelsInput({
    input_path: testSpritePath,
    layer_name: "Artwork",
    pixels: [
      { x: 7, y: 3, color: "#FF0000" },
      { x: 8, y: 3, color: "#AA000080" },
    ],
  });

  assert.equal(result.inputPath, testSpritePath);
  assert.equal(result.layerName, "Artwork");
  assert.deepEqual(result.pixels[1], { x: 8, y: 3, color: "#AA000080" });
});

test("rejects malformed pixels and invalid hex colors", () => {
  assert.throws(
    () => validateDrawPixelsInput({
      input_path: "/tmp/a.aseprite",
      pixels: [{ x: 1, y: 2, color: "red" }],
    }),
    /pixels\[0\]\.color must be #RRGGBB or #RRGGBBAA/,
  );
  assert.throws(
    () => validateDrawPixelsInput({
      input_path: "/tmp/a.aseprite",
      pixels: [],
    }),
    /pixels must be a non-empty array/,
  );
});

test("validates an absolute .aseprite path for read-only inspection", () => {
  assert.equal(typeof server.validateInspectSpriteInput, "function");

  const result = server.validateInspectSpriteInput({
    input_path: testSpritePath,
  });

  assert.deepEqual(result, {
    inputPath: testSpritePath,
  });
});

test("rejects relative and non-Aseprite inspection paths", () => {
  assert.equal(typeof server.validateInspectSpriteInput, "function");
  assert.throws(
    () => server.validateInspectSpriteInput({ input_path: "test-output/test.aseprite" }),
    /input_path must be an absolute path/,
  );
  assert.throws(
    () => server.validateInspectSpriteInput({ input_path: "/tmp/sprite.png" }),
    /input_path must end with .aseprite/,
  );
});

test("inspects a generated sprite without changing the file", { skip: !runIntegrationTests }, async () => {
  assert.equal(typeof server.inspectSprite, "function");
  const inputPath = testSpritePath;
  const before = await stat(inputPath);

  const result = await server.inspectSprite({ input_path: inputPath });

  const after = await stat(inputPath);
  assert.equal(after.size, before.size);
  assert.equal(after.mtimeMs, before.mtimeMs);
  assert.equal(result.width, 16);
  assert.equal(result.height, 16);
  assert.equal(result.frameCount, 1);
  assert.ok(result.layers.some((layer) => layer.name === "Layer 1"));
  assert.ok(result.layers.some((layer) => layer.name === "Artwork"));
  assert.ok(result.pixels.some((pixel) => pixel.color === "#FF2A2AFF"));
  assert.equal(result.pixelRepresentation, "layer-specific-frame");
  assert.equal(result.pixelsTruncated, false);
});

test("rejects symbolic links before inspecting a sprite", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aseprite-mcp-inspect-"));
  const linkPath = join(directory, "linked.aseprite");
  try {
    await symlink(
      testSpritePath,
      linkPath,
    );
    await assert.rejects(
      () => server.inspectSprite({ input_path: linkPath }),
      /input_path must be a regular, non-symbolic-link file/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
