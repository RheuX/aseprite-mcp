import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { rm, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { tmpdir } from "node:os";
import { promisify } from "node:util";

import * as server from "../server.js";

const testSpritePath = join(tmpdir(), "aseprite-mcp-integration-test.aseprite");
const runIntegrationTests = Boolean(process.env.ASEPRITE_PATH);
const executeFile = promisify(execFile);
const testDirectory = dirname(fileURLToPath(import.meta.url));
const CREATE_GROUPED_LAYER_SCRIPT = join(testDirectory, "fixtures/create_grouped_layer.lua");

async function createGroupedLayer(groupName, layerName) {
  await executeFile(process.env.ASEPRITE_PATH, [
    "--batch",
    "--script-param", `input_path=${testSpritePath}`,
    "--script-param", `group_name=${groupName}`,
    "--script-param", `layer_name=${layerName}`,
    "--script", CREATE_GROUPED_LAYER_SCRIPT,
  ]);
}

function assertArtworkIsPreserved(result) {
  assert.ok(result.layers.some((layer) => layer.name === "Artwork"));
  assert.ok(result.pixels.some((pixel) => pixel.layer === "Artwork" && pixel.x === 7 && pixel.y === 3 && pixel.color === "#FF2A2AFF"));
}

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

test("creates, draws, and inspects a sprite without changing it during inspection", { skip: !runIntegrationTests }, async () => {
  const before = await stat(testSpritePath);
  const result = await server.inspectSprite({ input_path: testSpritePath });
  const after = await stat(testSpritePath);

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

test("creates, renames, hides, and deletes a layer", { skip: !runIntegrationTests }, async () => {
  await server.createLayer({ input_path: testSpritePath, layer_name: "Outline" });
  let inspected = await server.inspectSprite({ input_path: testSpritePath });
  assert.ok(inspected.layers.some((layer) => layer.name === "Outline"));
  assertArtworkIsPreserved(inspected);

  await server.renameLayer({ input_path: testSpritePath, layer_name: "Outline", new_name: "Shading" });
  inspected = await server.inspectSprite({ input_path: testSpritePath });
  assert.ok(inspected.layers.some((layer) => layer.name === "Shading"));
  assertArtworkIsPreserved(inspected);

  await server.setLayerVisibility({ input_path: testSpritePath, layer_name: "Shading", visible: false });
  inspected = await server.inspectSprite({ input_path: testSpritePath });
  assert.equal(
    inspected.layers.find((layer) => layer.name === "Shading").visible,
    false,
  );
  assertArtworkIsPreserved(inspected);

  await server.deleteLayer({ input_path: testSpritePath, layer_name: "Shading" });
  inspected = await server.inspectSprite({ input_path: testSpritePath });
  assert.ok(!inspected.layers.some((layer) => layer.name === "Shading"));
  assertArtworkIsPreserved(inspected);
});

test("rejects a missing layer without modifying the sprite", { skip: !runIntegrationTests }, async () => {
  const before = await server.inspectSprite({ input_path: testSpritePath });
  await assert.rejects(
    () => server.deleteLayer({ input_path: testSpritePath, layer_name: "Missing" }),
    /layer not found: Missing/,
  );
  assert.deepEqual(await server.inspectSprite({ input_path: testSpritePath }), before);
});

test("manages a uniquely named nested layer", { skip: !runIntegrationTests }, async () => {
  await createGroupedLayer("Details", "Nested");
  await server.setLayerVisibility({ input_path: testSpritePath, layer_name: "Nested", visible: false });
  assert.equal(
    (await server.inspectSprite({ input_path: testSpritePath })).layers.find((layer) => layer.name === "Nested").visible,
    false,
  );
});

test("rejects an ambiguous layer name without modifying either match", { skip: !runIntegrationTests }, async () => {
  await createGroupedLayer("Duplicate Names", "Artwork");
  const before = await server.inspectSprite({ input_path: testSpritePath });
  await assert.rejects(
    () => server.setLayerVisibility({ input_path: testSpritePath, layer_name: "Artwork", visible: false }),
    /layer target is ambiguous: Artwork/,
  );
  assert.deepEqual(await server.inspectSprite({ input_path: testSpritePath }), before);
});

test("excludes child pixels when their parent group is hidden", { skip: !runIntegrationTests }, async () => {
  await createGroupedLayer("Hidden Details", "Grouped Pixel");
  assert.ok((await server.inspectSprite({ input_path: testSpritePath })).pixels.some((pixel) => pixel.layer === "Grouped Pixel"));

  await server.setLayerVisibility({ input_path: testSpritePath, layer_name: "Hidden Details", visible: false });
  assert.ok(!(await server.inspectSprite({ input_path: testSpritePath })).pixels.some((pixel) => pixel.layer === "Grouped Pixel"));

  await server.setLayerVisibility({ input_path: testSpritePath, layer_name: "Hidden Details", visible: true });
  assert.ok((await server.inspectSprite({ input_path: testSpritePath })).pixels.some((pixel) => pixel.layer === "Grouped Pixel"));
});
