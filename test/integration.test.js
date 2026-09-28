import assert from "node:assert/strict";
import { rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { tmpdir } from "node:os";

import * as server from "../server.js";

const testSpritePath = join(tmpdir(), "aseprite-mcp-integration-test.aseprite");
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
