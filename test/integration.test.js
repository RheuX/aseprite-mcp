import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

import * as server from "../server.js";

const testSpritePath = join(tmpdir(), "aseprite-mcp-integration-test.aseprite");
const testPngPath = join(tmpdir(), "aseprite-mcp-integration-test.png");
const heartSpritePath = join(tmpdir(), "aseprite-mcp-heart-workflow-test.aseprite");
const heartPngPath = join(tmpdir(), "aseprite-mcp-heart-workflow-test.png");
const HEART_WORKFLOW_PROMPT = "Using the Aseprite MCP only, create a 16×16 pixel-art heart with separate `Outline`, `Base`, and `Shading` layers. Use 3–5 colors. Inspect the sprite after drawing, make at least one correction based on the inspection, then export it to PNG. Do not manually edit the sprite in Aseprite. Report the exact MCP tool sequence you used and the final output paths.";
const HEART_WORKFLOW_OUTPUT_PATHS = ["/tmp/aseprite-mcp-heart.aseprite", "/tmp/aseprite-mcp-heart.png"];
const runIntegrationTests = Boolean(process.env.ASEPRITE_PATH);
const executeFile = promisify(execFile);
const testDirectory = dirname(fileURLToPath(import.meta.url));
const projectDirectory = dirname(testDirectory);
const CREATE_GROUPED_LAYER_SCRIPT = join(testDirectory, "fixtures/create_grouped_layer.lua");
const CREATE_OFFSET_CEL_SCRIPT = join(testDirectory, "fixtures/create_offset_cel.lua");
const CREATE_OFFCANVAS_CEL_SCRIPT = join(testDirectory, "fixtures/create_offcanvas_cel.lua");
const CREATE_INDEXED_SPRITE_SCRIPT = join(testDirectory, "fixtures/create_indexed_sprite.lua");
const CREATE_INDEXED_BACKGROUND_SCRIPT = join(testDirectory, "fixtures/create_indexed_background.lua");
const CREATE_PORTRAIT_PARTS_SCRIPT = join(testDirectory, "fixtures/create_portrait_parts.lua");
const READ_PNG_SCRIPT = join(testDirectory, "fixtures/read_png.lua");

async function createGroupedLayer(groupName, layerName) {
  await executeFile(process.env.ASEPRITE_PATH, [
    "--batch",
    "--script-param", `input_path=${testSpritePath}`,
    "--script-param", `group_name=${groupName}`,
    "--script-param", `layer_name=${layerName}`,
    "--script", CREATE_GROUPED_LAYER_SCRIPT,
  ]);
}

async function createOffsetCel(layerName) {
  await executeFile(process.env.ASEPRITE_PATH, [
    "--batch",
    "--script-param", `input_path=${testSpritePath}`,
    "--script-param", `layer_name=${layerName}`,
    "--script", CREATE_OFFSET_CEL_SCRIPT,
  ]);
}

async function createOffcanvasCel(layerName) {
  await executeFile(process.env.ASEPRITE_PATH, [
    "--batch",
    "--script-param", `input_path=${testSpritePath}`,
    "--script-param", `layer_name=${layerName}`,
    "--script", CREATE_OFFCANVAS_CEL_SCRIPT,
  ]);
}

async function createIndexedSprite(outputPath) {
  await executeFile(process.env.ASEPRITE_PATH, [
    "--batch",
    "--script-param", `output_path=${outputPath}`,
    "--script", CREATE_INDEXED_SPRITE_SCRIPT,
  ]);
}

async function createIndexedBackground(outputPath) {
  await executeFile(process.env.ASEPRITE_PATH, [
    "--batch",
    "--script-param", `output_path=${outputPath}`,
    "--script", CREATE_INDEXED_BACKGROUND_SCRIPT,
  ]);
}

function assertArtworkIsPreserved(result) {
  assert.ok(result.layers.some((layer) => layer.name === "Artwork"));
  assert.ok(result.pixels.some((pixel) => pixel.layer === "Artwork" && pixel.x === 7 && pixel.y === 3 && pixel.color === "#FF2A2AFF"));
}

async function withMcpClient(run) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(projectDirectory, "server.js")],
    cwd: projectDirectory,
    env: { ASEPRITE_PATH: process.env.ASEPRITE_PATH },
    stderr: "pipe",
  });
  const client = new Client({ name: "aseprite-mcp-heart-workflow-test", version: "1.0.0" });
  await client.connect(transport);
  try {
    return await run(async (name, arguments_) => {
      const result = await client.callTool({ name, arguments: arguments_ });
      assert.equal(result.isError, undefined, `${name} must succeed: ${result.content[0]?.text}`);
      return result.structuredContent;
    }, client);
  } finally {
    await client.close();
  }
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
    await rm(testPngPath, { force: true });
  });
}

test("exports a non-empty PNG without changing or overwriting the source sprite", { skip: !runIntegrationTests }, async () => {
  const sourceBefore = await readFile(testSpritePath);
  const result = await server.exportPng({ input_path: testSpritePath, output_path: testPngPath });
  const output = await stat(testPngPath);

  assert.equal(result.inputPath, testSpritePath);
  assert.equal(result.outputPath, testPngPath);
  assert.equal(result.bytes, output.size);
  assert.ok(output.size > 0);
  assert.deepEqual(
    (await readFile(testPngPath)).subarray(0, 8),
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  );
  assert.deepEqual(await readFile(testSpritePath), sourceBefore);
  await assert.rejects(
    () => server.exportPng({ input_path: testSpritePath, output_path: testPngPath }),
    /output_path already exists/,
  );
});

test("creates, inspects, corrects, and exports a layered 16 by 16 pixel-art heart using MCP operations only", { skip: !runIntegrationTests }, async () => {
  await rm(heartSpritePath, { force: true });
  await rm(heartPngPath, { force: true });

  try {
    const readme = await readFile(join(testDirectory, "..", "README.md"), "utf8");
    assert.ok(readme.includes(HEART_WORKFLOW_PROMPT));
    for (const outputPath of HEART_WORKFLOW_OUTPUT_PATHS) assert.ok(readme.includes(outputPath));

    await withMcpClient(async (callTool) => {
      await callTool("create_sprite", { width: 16, height: 16, output_path: heartSpritePath });
      for (const layerName of ["Outline", "Base", "Shading"]) {
        await callTool("create_layer", { input_path: heartSpritePath, layer_name: layerName });
      }

      await callTool("draw_pixels", {
        input_path: heartSpritePath,
        layer_name: "Outline",
        pixels: [
          { x: 4, y: 2, color: "#5C1234" }, { x: 5, y: 2, color: "#5C1234" }, { x: 6, y: 2, color: "#5C1234" },
          { x: 9, y: 2, color: "#5C1234" }, { x: 10, y: 2, color: "#5C1234" }, { x: 11, y: 2, color: "#5C1234" },
          { x: 3, y: 3, color: "#5C1234" }, { x: 7, y: 3, color: "#5C1234" }, { x: 8, y: 3, color: "#5C1234" }, { x: 12, y: 3, color: "#5C1234" },
          { x: 2, y: 4, color: "#5C1234" }, { x: 13, y: 4, color: "#5C1234" },
          { x: 2, y: 5, color: "#5C1234" }, { x: 13, y: 5, color: "#5C1234" },
          { x: 3, y: 7, color: "#5C1234" }, { x: 12, y: 7, color: "#5C1234" },
          { x: 4, y: 9, color: "#5C1234" }, { x: 11, y: 9, color: "#5C1234" },
          { x: 5, y: 11, color: "#5C1234" }, { x: 10, y: 11, color: "#5C1234" },
          { x: 6, y: 12, color: "#5C1234" }, { x: 9, y: 12, color: "#5C1234" }, { x: 7, y: 13, color: "#5C1234" }, { x: 8, y: 13, color: "#5C1234" },
        ],
      });
      await callTool("draw_pixels", {
      input_path: heartSpritePath,
      layer_name: "Base",
      pixels: [
        { x: 4, y: 3, color: "#D6245A" }, { x: 5, y: 3, color: "#D6245A" }, { x: 6, y: 3, color: "#D6245A" },
        { x: 9, y: 3, color: "#D6245A" }, { x: 10, y: 3, color: "#D6245A" }, { x: 11, y: 3, color: "#D6245A" },
        { x: 3, y: 4, color: "#D6245A" }, { x: 4, y: 4, color: "#D6245A" }, { x: 5, y: 4, color: "#D6245A" }, { x: 6, y: 4, color: "#D6245A" }, { x: 7, y: 4, color: "#D6245A" }, { x: 8, y: 4, color: "#D6245A" }, { x: 9, y: 4, color: "#D6245A" }, { x: 10, y: 4, color: "#D6245A" }, { x: 11, y: 4, color: "#D6245A" }, { x: 12, y: 4, color: "#D6245A" },
        { x: 3, y: 5, color: "#D6245A" }, { x: 4, y: 5, color: "#D6245A" }, { x: 5, y: 5, color: "#D6245A" }, { x: 6, y: 5, color: "#D6245A" }, { x: 7, y: 5, color: "#D6245A" }, { x: 8, y: 5, color: "#D6245A" }, { x: 9, y: 5, color: "#D6245A" }, { x: 10, y: 5, color: "#D6245A" }, { x: 11, y: 5, color: "#D6245A" }, { x: 12, y: 5, color: "#D6245A" },
        { x: 4, y: 6, color: "#D6245A" }, { x: 5, y: 6, color: "#D6245A" }, { x: 6, y: 6, color: "#D6245A" }, { x: 7, y: 6, color: "#D6245A" }, { x: 8, y: 6, color: "#D6245A" }, { x: 9, y: 6, color: "#D6245A" }, { x: 10, y: 6, color: "#D6245A" }, { x: 11, y: 6, color: "#D6245A" },
        { x: 5, y: 7, color: "#D6245A" }, { x: 6, y: 7, color: "#D6245A" }, { x: 7, y: 7, color: "#D6245A" }, { x: 8, y: 7, color: "#D6245A" }, { x: 9, y: 7, color: "#D6245A" }, { x: 10, y: 7, color: "#D6245A" },
        { x: 5, y: 8, color: "#D6245A" }, { x: 6, y: 8, color: "#D6245A" }, { x: 7, y: 8, color: "#D6245A" }, { x: 8, y: 8, color: "#D6245A" }, { x: 9, y: 8, color: "#D6245A" }, { x: 10, y: 8, color: "#D6245A" },
        { x: 6, y: 9, color: "#D6245A" }, { x: 7, y: 9, color: "#D6245A" }, { x: 8, y: 9, color: "#D6245A" }, { x: 9, y: 9, color: "#D6245A" },
        { x: 6, y: 10, color: "#D6245A" }, { x: 7, y: 10, color: "#D6245A" }, { x: 8, y: 10, color: "#D6245A" }, { x: 9, y: 10, color: "#D6245A" },
        { x: 7, y: 11, color: "#D6245A" }, { x: 8, y: 11, color: "#D6245A" }, { x: 7, y: 12, color: "#D6245A" }, { x: 8, y: 12, color: "#D6245A" },
      ],
      });
      await callTool("draw_pixels", {
      input_path: heartSpritePath,
      layer_name: "Shading",
      pixels: [
        { x: 10, y: 6, color: "#A50F3D" }, { x: 9, y: 7, color: "#A50F3D" }, { x: 8, y: 8, color: "#A50F3D" }, { x: 8, y: 9, color: "#A50F3D" }, { x: 8, y: 10, color: "#A50F3D" },
      ],
      });

      const beforeCorrection = await callTool("inspect_sprite", { input_path: heartSpritePath });
    assert.equal(beforeCorrection.width, 16);
    assert.equal(beforeCorrection.height, 16);
    assert.deepEqual(["Outline", "Base", "Shading"].every((name) => beforeCorrection.layers.some((layer) => layer.name === name)), true);
    assert.ok(!beforeCorrection.pixels.some((pixel) => pixel.layer === "Shading" && pixel.x === 5 && pixel.y === 4));

      await callTool("draw_pixels", {
        input_path: heartSpritePath,
        layer_name: "Outline",
        pixels: [{ x: 3, y: 6, color: "#5C1234" }, { x: 12, y: 6, color: "#5C1234" }, { x: 4, y: 8, color: "#5C1234" }, { x: 11, y: 8, color: "#5C1234" }, { x: 5, y: 10, color: "#5C1234" }, { x: 10, y: 10, color: "#5C1234" }],
      });
      await callTool("draw_pixels", {
        input_path: heartSpritePath,
        layer_name: "Base",
        pixels: [{ x: 4, y: 7, color: "#D6245A" }, { x: 11, y: 7, color: "#D6245A" }, { x: 5, y: 9, color: "#D6245A" }, { x: 10, y: 9, color: "#D6245A" }, { x: 6, y: 11, color: "#D6245A" }, { x: 9, y: 11, color: "#D6245A" }],
      });
      await callTool("draw_pixels", {
        input_path: heartSpritePath,
        layer_name: "Shading",
        pixels: [{ x: 5, y: 4, color: "#FF8AB5" }],
      });

    const afterCorrection = await callTool("inspect_sprite", { input_path: heartSpritePath });
    const colors = new Set(afterCorrection.pixels.map((pixel) => pixel.color));
    assert.deepEqual([...colors].sort(), ["#5C1234FF", "#A50F3DFF", "#D6245AFF", "#FF8AB5FF"]);
    assert.ok(afterCorrection.pixels.some((pixel) => pixel.layer === "Shading" && pixel.x === 5 && pixel.y === 4 && pixel.color === "#FF8AB5FF"));
    for (const [x, y] of [[3, 6], [12, 6], [4, 7], [11, 7], [4, 8], [11, 8], [5, 9], [10, 9], [5, 10], [10, 10], [6, 11], [9, 11]]) {
      assert.ok(afterCorrection.pixels.some((pixel) => pixel.x === x && pixel.y === y), `heart must not have a transparent gap at (${x}, ${y})`);
    }

      const exportResult = await callTool("export_png", { input_path: heartSpritePath, output_path: heartPngPath });
      assert.equal(exportResult.output_path, heartPngPath);
      const png = await readFile(heartPngPath);
      assert.deepEqual(png.subarray(0, 8), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      assert.equal(png.readUInt32BE(16), 16);
      assert.equal(png.readUInt32BE(20), 16);
    });
  } finally {
    await rm(heartSpritePath, { force: true });
    await rm(heartPngPath, { force: true });
  }
});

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
  assert.deepEqual(result.colors, [{ color: "#FF2A2AFF", pixel_count: 1 }]);
});

test("replaces an exact color globally or on one layer with the changed-pixel count", { skip: !runIntegrationTests }, async () => {
  const paletteSpritePath = join(tmpdir(), "aseprite-mcp-palette-editing-test.aseprite");
  try {
    await rm(paletteSpritePath, { force: true });
    await server.createSprite({ width: 3, height: 2, output_path: paletteSpritePath });
    await server.drawPixels({
      input_path: paletteSpritePath,
      layer_name: "Base",
      pixels: [{ x: 0, y: 0, color: "#AA0000" }, { x: 1, y: 0, color: "#AA0000" }, { x: 2, y: 0, color: "#0000AA" }],
    });
    await server.drawPixels({
      input_path: paletteSpritePath,
      layer_name: "Highlights",
      pixels: [{ x: 0, y: 0, color: "#AA0000" }],
    });

    const noOpResult = await server.replaceColor({
      input_path: paletteSpritePath,
      from_color: "#AA0000",
      to_color: "#AA0000",
      layer_name: "Base",
    });
    assert.equal(noOpResult.pixelCount, 0);

    const layerResult = await server.replaceColor({
      input_path: paletteSpritePath,
      from_color: "#AA0000",
      to_color: "#00AA00",
      layer_name: "Base",
    });
    assert.equal(layerResult.pixelCount, 2);

    const globalResult = await server.replaceColor({
      input_path: paletteSpritePath,
      from_color: "#AA0000",
      to_color: "#00AA00",
    });
    assert.equal(globalResult.pixelCount, 1);

    const inspected = await server.inspectSprite({ input_path: paletteSpritePath });
    assert.deepEqual(inspected.colors, [{ color: "#00AA00FF", pixel_count: 2 }, { color: "#0000AAFF", pixel_count: 1 }]);
    assert.deepEqual(inspected.composite_grid, ["AAB", "..."]);
    assert.deepEqual(inspected.composite_grid_legend, { A: "#00AA00FF", B: "#0000AAFF" });
  } finally {
    await rm(paletteSpritePath, { force: true });
  }
});

test("returns a visible composited grid with stable color symbols", { skip: !runIntegrationTests }, async () => {
  const gridSpritePath = join(tmpdir(), "aseprite-mcp-composite-grid-test.aseprite");
  try {
    await rm(gridSpritePath, { force: true });
    await server.createSprite({ width: 4, height: 3, output_path: gridSpritePath });
    await server.drawPixels({
      input_path: gridSpritePath,
      layer_name: "Base",
      pixels: [{ x: 0, y: 0, color: "#112233" }, { x: 2, y: 1, color: "#445566" }, { x: 3, y: 2, color: "#445566" }],
    });
    await server.drawPixels({
      input_path: gridSpritePath,
      layer_name: "Top",
      pixels: [{ x: 0, y: 0, color: "#AABBCC" }],
    });
    await server.drawPixels({
      input_path: gridSpritePath,
      layer_name: "Hidden",
      pixels: [{ x: 1, y: 1, color: "#FF0000" }],
    });
    await server.setLayerVisibility({ input_path: gridSpritePath, layer_name: "Hidden", visible: false });

    const first = await server.inspectSprite({ input_path: gridSpritePath });
    const second = await server.inspectSprite({ input_path: gridSpritePath });

    assert.deepEqual(first.composite_grid, ["A...", "..B.", "...B"]);
    assert.deepEqual(first.composite_grid_legend, { A: "#AABBCCFF", B: "#445566FF" });
    assert.equal(first.composite_grid_omitted, false);
    assert.equal(first.composite_grid.length, first.height);
    for (const row of first.composite_grid) assert.equal(row.length, first.width);
    assert.deepEqual(second.composite_grid, first.composite_grid);
    assert.deepEqual(second.composite_grid_legend, first.composite_grid_legend);
    assert.ok(!Object.values(first.composite_grid_legend).includes("#FF0000FF"));
  } finally {
    await rm(gridSpritePath, { force: true });
  }
});

test("omits the composited grid for sprites larger than 64 by 64", { skip: !runIntegrationTests }, async () => {
  const oversizedSpritePath = join(tmpdir(), "aseprite-mcp-oversized-grid-test.aseprite");
  try {
    await rm(oversizedSpritePath, { force: true });
    await server.createSprite({ width: 65, height: 1, output_path: oversizedSpritePath });
    const inspected = await server.inspectSprite({ input_path: oversizedSpritePath });

    assert.equal(inspected.composite_grid, null);
    assert.deepEqual(inspected.composite_grid_legend, {});
    assert.equal(inspected.composite_grid_omitted, true);
  } finally {
    await rm(oversizedSpritePath, { force: true });
  }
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

test("draws compact primitives and verifies their pixels by layer", { skip: !runIntegrationTests }, async () => {
  await server.drawRectangle({
    input_path: testSpritePath,
    x: 1,
    y: 1,
    width: 3,
    height: 2,
    color: "#112233",
    layer_name: "Primitives",
  });
  await server.drawLine({
    input_path: testSpritePath,
    x1: 0,
    y1: 0,
    x2: 3,
    y2: 3,
    color: "#ABCDEF",
    layer_name: "Primitives",
  });
  await server.erasePixels({
    input_path: testSpritePath,
    pixels: [{ x: 2, y: 1 }],
    layer_name: "Primitives",
  });
  await server.fillRegion({
    input_path: testSpritePath,
    x: 15,
    y: 15,
    color: "#00FF00",
    layer_name: "Flood Fill",
  });

  const inspected = await server.inspectSprite({ input_path: testSpritePath });
  assert.ok(inspected.pixels.some((pixel) => pixel.layer === "Primitives" && pixel.x === 3 && pixel.y === 1 && pixel.color === "#112233FF"));
  assert.ok(inspected.pixels.some((pixel) => pixel.layer === "Primitives" && pixel.x === 3 && pixel.y === 3 && pixel.color === "#ABCDEFFF"));
  assert.ok(!inspected.pixels.some((pixel) => pixel.layer === "Primitives" && pixel.x === 2 && pixel.y === 1));
  assert.ok(inspected.pixels.some((pixel) => pixel.layer === "Flood Fill" && pixel.x === 15 && pixel.y === 15 && pixel.color === "#00FF00FF"));
});

test("fills a region larger than one thousand pixels within the operation limit", { skip: !runIntegrationTests }, async () => {
  const fillPath = join(tmpdir(), "aseprite-mcp-fill-limit.aseprite");
  try {
    await server.createSprite({ width: 33, height: 32, output_path: fillPath });
    const result = await server.fillRegion({ input_path: fillPath, x: 0, y: 0, color: "#55AA00", layer_name: "Fill" });
    assert.equal(result.pixelCount, 1056);
    assert.equal((await server.inspectSprite({ input_path: fillPath })).pixels.filter((pixel) => pixel.layer === "Fill").length, 1056);
  } finally {
    await rm(fillPath, { force: true });
  }
});

test("targets an existing nested image layer without creating a duplicate", { skip: !runIntegrationTests }, async () => {
  await server.setLayerVisibility({ input_path: testSpritePath, layer_name: "Nested", visible: true });
  await server.drawRectangle({ input_path: testSpritePath, x: 2, y: 2, width: 1, height: 1, color: "#123456", layer_name: "Nested" });
  const inspected = await server.inspectSprite({ input_path: testSpritePath });
  assert.equal(inspected.layers.filter((layer) => layer.name === "Nested").length, 1);
  assert.ok(inspected.pixels.some((pixel) => pixel.layer === "Nested" && pixel.x === 2 && pixel.y === 2 && pixel.color === "#123456FF"));
});

test("draws inside the sprite canvas when the target cel is offset and cropped", { skip: !runIntegrationTests }, async () => {
  await createOffsetCel("Offset Cel");
  await server.drawRectangle({ input_path: testSpritePath, x: 0, y: 0, width: 1, height: 1, color: "#654321", layer_name: "Offset Cel" });
  assert.ok((await server.inspectSprite({ input_path: testSpritePath })).pixels.some((pixel) => pixel.layer === "Offset Cel" && pixel.x === 0 && pixel.y === 0 && pixel.color === "#654321FF"));
});

test("draw_pixels grows cropped cels and keeps the original composite pixels", { skip: !runIntegrationTests }, async () => {
  await withFreshSprite("draw-pixels-expand", async (spritePath) => {
    await withMcpClient(async (callTool) => {
      const target = { input_path: spritePath, layer_name: "Artwork" };
      await callTool("draw_rectangle", { ...target, x: 4, y: 4, width: 1, height: 1, color: "#00FF00" });
      const drawn = await callTool("draw_pixels", { ...target, pixels: [
        { x: 0, y: 0, color: "#FF0000" },
        { x: 7, y: 7, color: "#0000FF" },
      ] });
      assert.equal(drawn.pixel_count, 2);
      const { composite_grid: grid, composite_grid_legend: legend } = await callTool("inspect_sprite", { input_path: spritePath });
      assert.equal(legend[grid[0][0]], "#FF0000FF");
      assert.equal(legend[grid[4][4]], "#00FF00FF");
      assert.equal(legend[grid[7][7]], "#0000FFFF");
      assert.equal(grid[4][5], ".");
    });
  });
});

test("preserves off-canvas cel artwork while drawing within sprite bounds", { skip: !runIntegrationTests }, async () => {
  await createOffcanvasCel("Offcanvas Cel");
  await server.drawRectangle({ input_path: testSpritePath, x: 15, y: 15, width: 1, height: 1, color: "#0000FF", layer_name: "Offcanvas Cel" });
  const pixels = (await server.inspectSprite({ input_path: testSpritePath })).pixels.filter((pixel) => pixel.layer === "Offcanvas Cel");
  assert.ok(pixels.some((pixel) => pixel.x === -1 && pixel.y === 0 && pixel.color === "#FF0000FF"));
  assert.ok(pixels.some((pixel) => pixel.x === 0 && pixel.y === 0 && pixel.color === "#00FF00FF"));
  assert.ok(pixels.some((pixel) => pixel.x === 15 && pixel.y === 15 && pixel.color === "#0000FFFF"));
});

test("does not turn indexed-sprite padding opaque", { skip: !runIntegrationTests }, async () => {
  const indexedPath = join(tmpdir(), "aseprite-mcp-indexed.aseprite");
  try {
    await createIndexedSprite(indexedPath);
    await server.drawRectangle({ input_path: indexedPath, x: 0, y: 0, width: 1, height: 1, color: "#FF0000", layer_name: "Indexed Sparse" });
    const pixels = (await server.inspectSprite({ input_path: indexedPath })).pixels.filter((pixel) => pixel.layer === "Indexed Sparse");
    assert.equal(pixels.length, 2);
    assert.ok(pixels.some((pixel) => pixel.x === 0 && pixel.y === 0));
    assert.ok(pixels.some((pixel) => pixel.x === 5 && pixel.y === 5));
  } finally {
    await rm(indexedPath, { force: true });
  }
});

test("inspects opaque indexed background pixels at the transparent palette index", { skip: !runIntegrationTests }, async () => {
  const indexedPath = join(tmpdir(), "aseprite-mcp-indexed-background.aseprite");
  try {
    await createIndexedBackground(indexedPath);
    const inspected = await server.inspectSprite({ input_path: indexedPath });
    const pixels = inspected.pixels.filter((pixel) => pixel.layer === "Background");
    assert.equal(pixels.length, 4);
    assert.ok(pixels.some((pixel) => pixel.x === 0 && pixel.y === 0 && pixel.color === "#FF0000FF"));
    assert.deepEqual(inspected.composite_grid, ["AA", "AA"]);
    assert.deepEqual(inspected.composite_grid_legend, { A: "#FF0000FF" });
  } finally {
    await rm(indexedPath, { force: true });
  }
});

test("rejects erasing a background layer without modifying it", { skip: !runIntegrationTests }, async () => {
  const backgroundPath = join(tmpdir(), "aseprite-mcp-erase-background.aseprite");
  try {
    await createIndexedBackground(backgroundPath);
    const before = await server.inspectSprite({ input_path: backgroundPath });
    await assert.rejects(
      () => server.erasePixels({ input_path: backgroundPath, pixels: [{ x: 0, y: 0 }], layer_name: "Background" }),
      /cannot erase pixels from a background layer/,
    );
    assert.deepEqual(await server.inspectSprite({ input_path: backgroundPath }), before);
  } finally {
    await rm(backgroundPath, { force: true });
  }
});

async function withFreshSprite(name, run) {
  const spritePath = join(tmpdir(), `aseprite-mcp-${name}.aseprite`);
  try {
    await rm(spritePath, { force: true });
    await server.createSprite({ width: 8, height: 8, output_path: spritePath });
    await run(spritePath);
  } finally {
    await rm(spritePath, { force: true });
  }
}

function pixelKeys(inspected, layer) {
  return inspected.pixels
    .filter((pixel) => layer === undefined || pixel.layer === layer)
    .map(({ layer: pixelLayer, x, y, color }) => `${pixelLayer}@${x},${y}=${color}`)
    .sort();
}

test("appends an empty frame without changing frame zero", { skip: !runIntegrationTests }, async () => {
  await withFreshSprite("frame-empty", async (spritePath) => {
    await server.drawPixels({ input_path: spritePath, pixels: [{ x: 1, y: 1, color: "#FF0000" }] });
    const frameZeroBefore = await server.inspectSprite({ input_path: spritePath });

    assert.deepEqual(await server.createFrame({ input_path: spritePath }), { inputPath: spritePath, frameIndex: 1, frameCount: 2 });

    const frameZero = await server.inspectSprite({ input_path: spritePath });
    const frameOne = await server.inspectSprite({ input_path: spritePath, frame_index: 1 });
    assert.equal(frameZero.frameCount, 2);
    assert.equal(frameOne.inspectedFrame, 1);
    assert.deepEqual(frameOne.pixels, []);
    assert.deepEqual(frameOne.colors, []);
    assert.deepEqual(pixelKeys(frameZero), pixelKeys(frameZeroBefore));
    assert.deepEqual(frameZero.composite_grid, frameZeroBefore.composite_grid);
  });
});

test("duplicates a frame into independent cels", { skip: !runIntegrationTests }, async () => {
  await withFreshSprite("frame-duplicate", async (spritePath) => {
    await server.drawPixels({ input_path: spritePath, layer_name: "Base", pixels: [{ x: 2, y: 2, color: "#00FF00" }] });
    await server.drawPixels({ input_path: spritePath, layer_name: "Detail", pixels: [{ x: 3, y: 3, color: "#0000FF" }] });

    assert.deepEqual(await server.createFrame({ input_path: spritePath, source_frame: 0 }), { inputPath: spritePath, frameIndex: 1, frameCount: 2 });
    const frameZero = await server.inspectSprite({ input_path: spritePath });
    const duplicate = await server.inspectSprite({ input_path: spritePath, frame_index: 1 });
    assert.deepEqual(pixelKeys(duplicate), pixelKeys(frameZero));
    assert.deepEqual(duplicate.composite_grid, frameZero.composite_grid);

    await server.drawPixels({ input_path: spritePath, layer_name: "Base", frame_index: 1, pixels: [{ x: 2, y: 2, color: "#FFFF00" }] });
    assert.deepEqual(pixelKeys(await server.inspectSprite({ input_path: spritePath })), pixelKeys(frameZero));
    assert.ok((await server.inspectSprite({ input_path: spritePath, frame_index: 1 })).pixels
      .some((pixel) => pixel.layer === "Base" && pixel.x === 2 && pixel.y === 2 && pixel.color === "#FFFF00FF"));
  });
});

test("keeps every drawing primitive isolated to its target frame", { skip: !runIntegrationTests }, async () => {
  await withFreshSprite("frame-isolation", async (spritePath) => {
    await server.drawRectangle({ input_path: spritePath, x: 0, y: 0, width: 2, height: 2, color: "#FF0000" });
    await server.createFrame({ input_path: spritePath, source_frame: 0 });
    const frameZero = await server.inspectSprite({ input_path: spritePath });

    await server.drawRectangle({ input_path: spritePath, frame_index: 1, x: 4, y: 0, width: 2, height: 1, color: "#00FF00" });
    await server.drawLine({ input_path: spritePath, frame_index: 1, x1: 0, y1: 5, x2: 3, y2: 5, color: "#0000FF" });
    await server.erasePixels({ input_path: spritePath, frame_index: 1, pixels: [{ x: 0, y: 0 }] });
    await server.fillRegion({ input_path: spritePath, frame_index: 1, x: 1, y: 1, color: "#FFFFFF" });
    await server.drawPixels({ input_path: spritePath, frame_index: 1, pixels: [{ x: 3, y: 3, color: "#123456" }] });

    assert.deepEqual(pixelKeys(await server.inspectSprite({ input_path: spritePath })), pixelKeys(frameZero));
    const frameOne = await server.inspectSprite({ input_path: spritePath, frame_index: 1 });
    assert.deepEqual(frameOne.composite_grid, [
      ".A..BB..",
      "AA......",
      "........",
      "...C....",
      "........",
      "DDDD....",
      "........",
      "........",
    ]);
    assert.deepEqual(frameOne.composite_grid_legend, { A: "#FFFFFFFF", B: "#00FF00FF", C: "#123456FF", D: "#0000FFFF" });
  });
});

test("draws into a named layer on a nonzero frame", { skip: !runIntegrationTests }, async () => {
  await withFreshSprite("frame-layer", async (spritePath) => {
    await server.drawPixels({ input_path: spritePath, layer_name: "Shading", pixels: [{ x: 0, y: 0, color: "#333333" }] });
    await server.createFrame({ input_path: spritePath });
    const result = await server.drawRectangle({ input_path: spritePath, layer_name: "Shading", frame_index: 1, x: 6, y: 6, width: 1, height: 1, color: "#999999" });
    assert.equal(result.layerName, "Shading");

    const frameOne = await server.inspectSprite({ input_path: spritePath, frame_index: 1 });
    assert.deepEqual(pixelKeys(frameOne), ["Shading@6,6=#999999FF"]);
    assert.equal(frameOne.layers.filter((layer) => layer.name === "Shading").length, 1);
    assert.deepEqual(pixelKeys(await server.inspectSprite({ input_path: spritePath })), ["Shading@0,0=#333333FF"]);
  });
});

test("inspects distinct composites and stable frame metadata per frame", { skip: !runIntegrationTests }, async () => {
  await withFreshSprite("frame-metadata", async (spritePath) => {
    await server.drawPixels({ input_path: spritePath, pixels: [{ x: 0, y: 0, color: "#FF0000" }] });
    await server.createFrame({ input_path: spritePath });
    await server.drawPixels({ input_path: spritePath, frame_index: 1, pixels: [{ x: 7, y: 7, color: "#00FF00" }] });
    await server.setFrameDuration({ input_path: spritePath, frame_index: 0, duration_ms: 250 });

    const frameZero = await server.inspectSprite({ input_path: spritePath });
    const frameOne = await server.inspectSprite({ input_path: spritePath, frame_index: 1 });
    assert.equal(frameZero.inspectedFrame, 0);
    assert.equal(frameOne.inspectedFrame, 1);
    assert.equal(frameZero.frameCount, 2);
    assert.equal(frameOne.frameCount, 2);
    assert.deepEqual(frameZero.frames, [{ index: 0, durationMs: 250 }, { index: 1, durationMs: 100 }]);
    assert.deepEqual(frameOne.frames, frameZero.frames);
    assert.deepEqual(frameZero.composite_grid, ["A.......", "........", "........", "........", "........", "........", "........", "........"]);
    assert.deepEqual(frameZero.composite_grid_legend, { A: "#FF0000FF" });
    assert.deepEqual(frameOne.composite_grid, ["........", "........", "........", "........", "........", "........", "........", ".......A"]);
    assert.deepEqual(frameOne.composite_grid_legend, { A: "#00FF00FF" });

    await server.createFrame({ input_path: spritePath, source_frame: 0 });
    assert.deepEqual((await server.inspectSprite({ input_path: spritePath, frame_index: 2 })).frames,
      [{ index: 0, durationMs: 250 }, { index: 1, durationMs: 100 }, { index: 2, durationMs: 250 }]);
  });
});

test("composites visible layers on a nonzero frame and reports per-frame cels", { skip: !runIntegrationTests }, async () => {
  await withFreshSprite("frame-layers", async (spritePath) => {
    await server.drawPixels({ input_path: spritePath, layer_name: "Base", pixels: [{ x: 0, y: 0, color: "#FF0000" }] });
    await server.createFrame({ input_path: spritePath });
    await server.drawPixels({ input_path: spritePath, layer_name: "Base", frame_index: 1, pixels: [{ x: 1, y: 1, color: "#FF0000" }, { x: 2, y: 1, color: "#FF0000" }] });
    await server.drawPixels({ input_path: spritePath, layer_name: "Detail", frame_index: 1, pixels: [{ x: 2, y: 1, color: "#0000FF" }] });

    const frameZero = await server.inspectSprite({ input_path: spritePath });
    const frameOne = await server.inspectSprite({ input_path: spritePath, frame_index: 1 });
    const hasCel = (inspected, name) => inspected.layers.find((layer) => layer.name === name).hasCel;
    assert.equal(hasCel(frameZero, "Base"), true);
    assert.equal(hasCel(frameZero, "Detail"), false);
    assert.equal(hasCel(frameOne, "Base"), true);
    assert.equal(hasCel(frameOne, "Detail"), true);
    assert.deepEqual(frameOne.composite_grid.slice(0, 2), ["........", ".AB....."]);
    assert.deepEqual(frameOne.composite_grid_legend, { A: "#FF0000FF", B: "#0000FFFF" });

    await server.setLayerVisibility({ input_path: spritePath, layer_name: "Detail", visible: false });
    const hidden = await server.inspectSprite({ input_path: spritePath, frame_index: 1 });
    const detail = hidden.layers.find((layer) => layer.name === "Detail");
    assert.equal(detail.visible, false);
    assert.equal(detail.hasCel, true);
    assert.deepEqual(hidden.composite_grid.slice(0, 2), ["........", ".AA....."]);
    assert.deepEqual(hidden.composite_grid_legend, { A: "#FF0000FF" });
    assert.deepEqual(hidden.colors, [{ color: "#FF0000FF", pixel_count: 2 }]);
    assert.deepEqual(pixelKeys(hidden, "Detail"), []);
  });
});

test("keeps indexed transparency when duplicating and drawing on a nonzero frame", { skip: !runIntegrationTests }, async () => {
  const indexedPath = join(tmpdir(), "aseprite-mcp-indexed-frames.aseprite");
  try {
    await createIndexedSprite(indexedPath);
    await server.createFrame({ input_path: indexedPath, source_frame: 0 });
    await server.drawRectangle({ input_path: indexedPath, frame_index: 1, x: 0, y: 0, width: 1, height: 1, color: "#FF0000", layer_name: "Indexed Sparse" });
    await server.createFrame({ input_path: indexedPath });
    await server.drawPixels({ input_path: indexedPath, frame_index: 2, layer_name: "Indexed Sparse", pixels: [{ x: 9, y: 9, color: "#FF0000" }] });

    const frameZero = (await server.inspectSprite({ input_path: indexedPath })).pixels.filter((pixel) => pixel.layer === "Indexed Sparse");
    const frameOne = (await server.inspectSprite({ input_path: indexedPath, frame_index: 1 })).pixels.filter((pixel) => pixel.layer === "Indexed Sparse");
    const frameTwo = await server.inspectSprite({ input_path: indexedPath, frame_index: 2 });
    assert.deepEqual(frameZero.map(({ x, y }) => `${x},${y}`), ["5,5"]);
    assert.deepEqual(frameOne.map(({ x, y }) => `${x},${y}`).sort(), ["0,0", "5,5"]);
    assert.deepEqual(frameTwo.pixels.filter((pixel) => pixel.layer === "Indexed Sparse").map(({ x, y }) => `${x},${y}`), ["9,9"]);
    assert.equal(frameTwo.colors.length, 1);
    assert.equal(frameTwo.composite_grid.join("").replaceAll(".", ""), "A");
    assert.equal(frameTwo.composite_grid[9][9], "A");
  } finally {
    await rm(indexedPath, { force: true });
  }
});

test("rejects out-of-range frames without saving the sprite", { skip: !runIntegrationTests }, async () => {
  await withFreshSprite("frame-invalid", async (spritePath) => {
    await server.drawPixels({ input_path: spritePath, pixels: [{ x: 1, y: 1, color: "#FF0000" }] });
    const before = await readFile(spritePath);
    const beforeStat = await stat(spritePath);
    const outOfRange = /frame_index out of range: 1 \(sprite has 1 frames\)/;

    for (const run of [
      () => server.drawPixels({ input_path: spritePath, frame_index: 1, layer_name: "New Layer", pixels: [{ x: 0, y: 0, color: "#00FF00" }] }),
      () => server.drawRectangle({ input_path: spritePath, frame_index: 1, x: 0, y: 0, width: 1, height: 1, color: "#00FF00" }),
      () => server.drawLine({ input_path: spritePath, frame_index: 1, x1: 0, y1: 0, x2: 1, y2: 1, color: "#00FF00" }),
      () => server.erasePixels({ input_path: spritePath, frame_index: 1, pixels: [{ x: 1, y: 1 }] }),
      () => server.fillRegion({ input_path: spritePath, frame_index: 1, x: 0, y: 0, color: "#00FF00" }),
      () => server.inspectSprite({ input_path: spritePath, frame_index: 1 }),
    ]) {
      await assert.rejects(run, outOfRange);
    }
    await assert.rejects(() => server.createFrame({ input_path: spritePath, source_frame: 1 }), /source_frame out of range: 1 \(sprite has 1 frames\)/);
    await assert.rejects(() => server.drawPixels({ input_path: spritePath, frame_index: -1, pixels: [{ x: 0, y: 0, color: "#00FF00" }] }), /frame_index must be a non-negative integer/);

    assert.deepEqual(await readFile(spritePath), before);
    assert.equal((await stat(spritePath)).mtimeMs, beforeStat.mtimeMs);
  });
});

test("sets durations on individual frames without touching other frames or artwork", { skip: !runIntegrationTests }, async () => {
  await withFreshSprite("frame-duration", async (spritePath) => {
    await server.drawPixels({ input_path: spritePath, pixels: [{ x: 0, y: 0, color: "#FF0000" }] });
    await server.createFrame({ input_path: spritePath, source_frame: 0 });
    await server.createFrame({ input_path: spritePath, source_frame: 0 });
    const composites = async () => Promise.all([0, 1, 2].map(async (frameIndex) => {
      const inspected = await server.inspectSprite({ input_path: spritePath, frame_index: frameIndex });
      return { pixels: pixelKeys(inspected), grid: inspected.composite_grid, legend: inspected.composite_grid_legend };
    }));
    const artworkBefore = await composites();
    assert.deepEqual((await server.inspectSprite({ input_path: spritePath })).frames,
      [{ index: 0, durationMs: 100 }, { index: 1, durationMs: 100 }, { index: 2, durationMs: 100 }]);

    assert.deepEqual(await server.setFrameDuration({ input_path: spritePath, frame_index: 0, duration_ms: 100 }),
      { inputPath: spritePath, frameIndex: 0, durationMs: 100 });
    await server.setFrameDuration({ input_path: spritePath, frame_index: 1, duration_ms: 250 });
    await server.setFrameDuration({ input_path: spritePath, frame_index: 2, duration_ms: 40 });
    assert.deepEqual((await server.inspectSprite({ input_path: spritePath, frame_index: 2 })).frames,
      [{ index: 0, durationMs: 100 }, { index: 1, durationMs: 250 }, { index: 2, durationMs: 40 }]);

    await server.setFrameDuration({ input_path: spritePath, frame_index: 2, duration_ms: 65535 });
    assert.deepEqual((await server.inspectSprite({ input_path: spritePath })).frames,
      [{ index: 0, durationMs: 100 }, { index: 1, durationMs: 250 }, { index: 2, durationMs: 65535 }]);
    assert.deepEqual(await composites(), artworkBefore);
  });
});

test("creates animation tags with every supported direction", { skip: !runIntegrationTests }, async () => {
  await withFreshSprite("tag-directions", async (spritePath) => {
    for (let index = 0; index < 5; index += 1) await server.createFrame({ input_path: spritePath });
    assert.deepEqual((await server.inspectSprite({ input_path: spritePath })).tags, []);

    assert.deepEqual(await server.createTag({ input_path: spritePath, name: "idle", from_frame: 0, to_frame: 2 }),
      { inputPath: spritePath, name: "idle", fromFrame: 0, toFrame: 2, direction: "forward" });
    await server.createTag({ input_path: spritePath, name: "back", from_frame: 3, to_frame: 5, direction: "reverse" });
    await server.createTag({ input_path: spritePath, name: "bounce", from_frame: 1, to_frame: 4, direction: "pingpong" });
    await server.createTag({ input_path: spritePath, name: "single", from_frame: 5, to_frame: 5, direction: "pingpong_reverse" });

    // Aseprite keeps tags ordered by start frame, not creation order.
    assert.deepEqual((await server.inspectSprite({ input_path: spritePath, frame_index: 5 })).tags, [
      { name: "idle", fromFrame: 0, toFrame: 2, direction: "forward" },
      { name: "bounce", fromFrame: 1, toFrame: 4, direction: "pingpong" },
      { name: "back", fromFrame: 3, toFrame: 5, direction: "reverse" },
      { name: "single", fromFrame: 5, toFrame: 5, direction: "pingpong_reverse" },
    ]);
  });
});

test("rejects invalid timing and tag requests without saving the sprite", { skip: !runIntegrationTests }, async () => {
  await withFreshSprite("tag-invalid", async (spritePath) => {
    await server.drawPixels({ input_path: spritePath, pixels: [{ x: 1, y: 1, color: "#FF0000" }] });
    await server.createFrame({ input_path: spritePath });
    await server.createTag({ input_path: spritePath, name: "idle", from_frame: 0, to_frame: 1, direction: "pingpong" });
    const before = await readFile(spritePath);
    const beforeStat = await stat(spritePath);

    await assert.rejects(() => server.createTag({ input_path: spritePath, name: "idle", from_frame: 0, to_frame: 0, direction: "reverse" }), /tag already exists: idle/);
    await assert.rejects(() => server.createTag({ input_path: spritePath, name: "walk", from_frame: 1, to_frame: 2 }), /to_frame out of range: 2 \(sprite has 2 frames\)/);
    await assert.rejects(() => server.createTag({ input_path: spritePath, name: "walk", from_frame: 1, to_frame: 0 }), /from_frame must be less than or equal to to_frame/);
    await assert.rejects(() => server.setFrameDuration({ input_path: spritePath, frame_index: 2, duration_ms: 100 }), /frame_index out of range: 2 \(sprite has 2 frames\)/);
    for (const durationMs of [0, -5, 12.5, 65536]) {
      await assert.rejects(() => server.setFrameDuration({ input_path: spritePath, frame_index: 0, duration_ms: durationMs }), /duration_ms must be an integer between 1 and 65535/);
    }

    assert.deepEqual(await readFile(spritePath), before);
    assert.equal((await stat(spritePath)).mtimeMs, beforeStat.mtimeMs);
    assert.deepEqual((await server.inspectSprite({ input_path: spritePath })).tags, [{ name: "idle", fromFrame: 0, toFrame: 1, direction: "pingpong" }]);
  });
});

test("builds idle, walk, and attack animations with explicit timing through the MCP", { skip: !runIntegrationTests }, async () => {
  const spritePath = join(tmpdir(), "aseprite-mcp-animation-tags.aseprite");
  const animations = [
    { name: "idle", from: 0, to: 3, durationMs: 150, direction: "pingpong" },
    { name: "walk", from: 4, to: 11, durationMs: 80, direction: "forward" },
    { name: "attack", from: 12, to: 17, durationMs: 60, direction: "forward" },
  ];
  try {
    await rm(spritePath, { force: true });
    await withMcpClient(async (callTool) => {
      await callTool("create_sprite", { width: 8, height: 8, output_path: spritePath });
      for (let index = 1; index < 18; index += 1) {
        assert.equal((await callTool("create_frame", { input_path: spritePath })).frame_index, index);
      }
      for (const { name, from, to, durationMs, direction } of animations) {
        for (let frameIndex = from; frameIndex <= to; frameIndex += 1) {
          assert.deepEqual(await callTool("set_frame_duration", { input_path: spritePath, frame_index: frameIndex, duration_ms: durationMs }),
            { ok: true, input_path: spritePath, frame_index: frameIndex, duration_ms: durationMs });
        }
        assert.deepEqual(await callTool("create_tag", { input_path: spritePath, name, from_frame: from, to_frame: to, direction }),
          { ok: true, input_path: spritePath, name, from_frame: from, to_frame: to, direction });
      }
      await callTool("set_frame_duration", { input_path: spritePath, frame_index: 17, duration_ms: 200 });

      const inspected = await callTool("inspect_sprite", { input_path: spritePath, frame_index: 12 });
      assert.equal(inspected.frameCount, 18);
      assert.deepEqual(inspected.tags, animations.map(({ name, from, to, direction }) => ({ name, fromFrame: from, toFrame: to, direction })));
      assert.deepEqual(inspected.frames, Array.from({ length: 18 }, (_, index) => ({
        index,
        durationMs: index === 17 ? 200 : animations.find(({ from, to }) => index >= from && index <= to).durationMs,
      })));
    });
  } finally {
    await rm(spritePath, { force: true });
  }
});

test("exports only frame zero from a multi-frame sprite", { skip: !runIntegrationTests }, async () => {
  const pngPath = join(tmpdir(), "aseprite-mcp-frame-export.png");
  await withFreshSprite("frame-export", async (spritePath) => {
    try {
      await rm(pngPath, { force: true });
      await server.drawPixels({ input_path: spritePath, pixels: [{ x: 0, y: 0, color: "#FF0000" }] });
      await server.createFrame({ input_path: spritePath, source_frame: 0 });
      const result = await server.exportPng({ input_path: spritePath, output_path: pngPath });
      assert.ok(result.bytes > 0);
    } finally {
      await rm(pngPath, { force: true });
    }
  });
});

async function readPng(pngPath) {
  const { stdout } = await executeFile(process.env.ASEPRITE_PATH, [
    "--batch",
    "--script-param", `input_path=${pngPath}`,
    "--script", READ_PNG_SCRIPT,
  ]);
  const line = stdout.split(/\r?\n/).find((candidate) => candidate.startsWith("__PNG__"));
  return JSON.parse(line.slice("__PNG__".length));
}

test("returns an inline nearest-neighbor composite of the selected frame", { skip: !runIntegrationTests }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "aseprite-mcp-preview-test-"));
  const inputPath = join(directory, "frames.aseprite");
  const previewPath = join(directory, "preview.png");
  try {
    await withMcpClient(async (callTool, client) => {
      await callTool("create_sprite", { output_path: inputPath, width: 2, height: 2 });
      await callTool("draw_pixels", { input_path: inputPath, pixels: [{ x: 0, y: 0, color: "#FF0000" }] });
      await callTool("create_frame", { input_path: inputPath });
      await callTool("draw_pixels", { input_path: inputPath, frame_index: 1, pixels: [{ x: 1, y: 0, color: "#00FF0080" }] });
      const sourceBefore = await readFile(inputPath);

      const preview = await client.callTool({ name: "preview_sprite", arguments: { input_path: inputPath, frame_index: 1, scale: 2 } });
      assert.equal(preview.isError, undefined, preview.content[0]?.text);
      assert.deepEqual(preview.structuredContent, { ok: true, input_path: inputPath, frame_index: 1, scale: 2, width: 4, height: 4 });
      const image = preview.content.find(({ type }) => type === "image");
      assert.equal(image?.mimeType, "image/png");
      await writeFile(previewPath, Buffer.from(image.data, "base64"));
      assert.deepEqual(await readPng(previewPath), {
        width: 4, height: 4, pixels: ["2,0=#00FF0080", "3,0=#00FF0080", "2,1=#00FF0080", "3,1=#00FF0080"],
      });

      const invalid = await client.callTool({ name: "preview_sprite", arguments: { input_path: inputPath, frame_index: 2 } });
      assert.equal(invalid.isError, true);
      assert.match(invalid.content[0].text, /frame_index out of range/);
      assert.deepEqual(await readFile(inputPath), sourceBefore);

      const stripPath = join(directory, "strip.aseprite");
      await callTool("create_sprite", { output_path: stripPath, width: 2001, height: 1 });
      const tooWide = await client.callTool({ name: "preview_sprite", arguments: { input_path: stripPath, scale: 4 } });
      assert.equal(tooWide.isError, true);
      assert.match(tooWide.content[0].text, /8000 pixels per side/);
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("exports a sprite sheet with frame bounds, durations and animation tags", { skip: !runIntegrationTests }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "aseprite-mcp-sheet-test-"));
  const inputPath = join(directory, "frames.aseprite");
  const outputPath = join(directory, "characters.png");
  const dataPath = join(directory, "characters.json");
  try {
    await withMcpClient(async (callTool, client) => {
      await callTool("create_sprite", { output_path: inputPath, width: 2, height: 2 });
      await callTool("draw_pixels", { input_path: inputPath, pixels: [{ x: 0, y: 0, color: "#FF0000" }] });
      await callTool("create_frame", { input_path: inputPath });
      await callTool("draw_pixels", { input_path: inputPath, frame_index: 1, pixels: [{ x: 1, y: 0, color: "#00FF00" }] });
      await callTool("set_frame_duration", { input_path: inputPath, frame_index: 1, duration_ms: 240 });
      await callTool("create_tag", { input_path: inputPath, name: "Idle", from_frame: 0, to_frame: 1, direction: "pingpong" });
      const sourceBefore = await readFile(inputPath);
      const args = { input_path: inputPath, output_path: outputPath };

      await writeFile(dataPath, "existing");
      const collision = await client.callTool({ name: "export_spritesheet", arguments: args });
      assert.equal(collision.isError, true);
      assert.equal(await readFile(dataPath, "utf8"), "existing");
      await assert.rejects(stat(outputPath), { code: "ENOENT" });
      await rm(dataPath);

      const result = await callTool("export_spritesheet", args);
      assert.deepEqual(result, {
        ok: true, input_path: inputPath, output_path: outputPath, bytes: (await stat(outputPath)).size, data_path: dataPath, frame_count: 2,
      });
      const { frames, meta } = JSON.parse(await readFile(dataPath, "utf8"));
      assert.equal(meta.image, "characters.png");
      const { name, from, to, direction } = meta.frameTags[0];
      assert.deepEqual({ name, from, to, direction }, { name: "Idle", from: 0, to: 1, direction: "pingpong" });
      assert.deepEqual(frames.map(({ duration, frame: { w, h } }) => [duration, w, h]), [[100, 2, 2], [240, 2, 2]]);
      const sheet = await readPng(outputPath);
      assert.deepEqual(new Set(sheet.pixels), new Set([
        `${frames[0].frame.x},${frames[0].frame.y}=#FF0000FF`,
        `${frames[1].frame.x + 1},${frames[1].frame.y}=#00FF00FF`,
      ]));
      assert.deepEqual(await readFile(inputPath), sourceBefore);
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

async function withPortraitParts(run) {
  const directory = await mkdtemp(join(tmpdir(), "aseprite-mcp-portrait-"));
  const spritePath = join(directory, "portrait_parts.aseprite");
  try {
    await executeFile(process.env.ASEPRITE_PATH, [
      "--batch",
      "--script-param", `output_path=${spritePath}`,
      "--script", CREATE_PORTRAIT_PARTS_SCRIPT,
    ]);
    await run(spritePath, (name) => join(directory, name));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("exports a small layer at full canvas size with its exact source coordinates", { skip: !runIntegrationTests }, async () => {
  await withPortraitParts(async (spritePath, outputPath) => {
    const sourceBefore = await readFile(spritePath);
    const result = await server.exportLayer({ input_path: spritePath, layer_name: "eyes_01", output_path: outputPath("eyes_01.png") });
    assert.equal(result.layerPath, "eyes/eyes_01");
    assert.equal(result.frameIndex, 0);
    assert.equal(result.bytes, (await stat(outputPath("eyes_01.png"))).size);
    assert.deepEqual(await readPng(outputPath("eyes_01.png")), { width: 16, height: 16, pixels: ["5,6=#0000FFFF"] });
    assert.deepEqual(await readFile(spritePath), sourceBefore);
  });
});

test("exports a hidden variant without its siblings or changing source visibility", { skip: !runIntegrationTests }, async () => {
  await withPortraitParts(async (spritePath, outputPath) => {
    const sourceBefore = await readFile(spritePath);
    const layersBefore = (await server.inspectSprite({ input_path: spritePath })).layers;
    await server.exportLayer({ input_path: spritePath, layer_name: "eyes/eyes_02", output_path: outputPath("eyes_02.png") });
    assert.deepEqual(await readPng(outputPath("eyes_02.png")), { width: 16, height: 16, pixels: ["9,6=#00FF00FF"] });
    assert.deepEqual((await server.inspectSprite({ input_path: spritePath })).layers, layersBefore);
    assert.deepEqual(await readFile(spritePath), sourceBefore);
  });
});

test("targets same-named nested layers by path and rejects the ambiguous bare name", { skip: !runIntegrationTests }, async () => {
  await withPortraitParts(async (spritePath, outputPath) => {
    await server.exportLayer({ input_path: spritePath, layer_name: "hair_back/hair_01", output_path: outputPath("hair_back_01.png") });
    await server.exportLayer({ input_path: spritePath, layer_name: "hair_front/hair_01", output_path: outputPath("hair_front_01.png") });
    assert.deepEqual((await readPng(outputPath("hair_back_01.png"))).pixels, ["2,2=#FFFF00FF"]);
    assert.deepEqual((await readPng(outputPath("hair_front_01.png"))).pixels, ["12,1=#FF0000FF", "13,1=#FF0000FF", "13,2=#FF0000FF"]);
    await assert.rejects(
      () => server.exportLayer({ input_path: spritePath, layer_name: "hair_01", output_path: outputPath("hair_01.png") }),
      /layer target is ambiguous: hair_01/,
    );
    await assert.rejects(stat(outputPath("hair_01.png")), { code: "ENOENT" });
  });
});

test("exports a group composited by child visibility, order, and opacity", { skip: !runIntegrationTests }, async () => {
  await withPortraitParts(async (spritePath, outputPath) => {
    await server.exportLayer({ input_path: spritePath, layer_name: "hair_front", output_path: outputPath("hair_front.png") });
    assert.deepEqual(await readPng(outputPath("hair_front.png")), {
      width: 16,
      height: 16,
      pixels: ["12,1=#00FF00FF", "13,1=#7F0080FF", "13,2=#FF0000FF"],
    });
  });
});

test("rejects missing layers and frames without creating an output", { skip: !runIntegrationTests }, async () => {
  await withPortraitParts(async (spritePath, outputPath) => {
    await assert.rejects(
      () => server.exportLayer({ input_path: spritePath, layer_name: "eyes/eyes_03", output_path: outputPath("missing.png") }),
      /layer not found: eyes\/eyes_03/,
    );
    await assert.rejects(
      () => server.exportLayer({ input_path: spritePath, layer_name: "eyes_01", output_path: outputPath("missing.png"), frame_index: 1 }),
      /frame_index out of range: 1 \(sprite has 1 frames\)/,
    );
    await assert.rejects(stat(outputPath("missing.png")), { code: "ENOENT" });

    await server.exportLayer({ input_path: spritePath, layer_name: "eyes_01", output_path: outputPath("eyes_01.png") });
    await assert.rejects(
      () => server.exportLayer({ input_path: spritePath, layer_name: "eyes_02", output_path: outputPath("eyes_01.png") }),
      /output_path already exists/,
    );
  });
});

test("exports a layer from a nonzero frame", { skip: !runIntegrationTests }, async () => {
  await withFreshSprite("export-layer-frame", async (spritePath) => {
    const pngPath = join(tmpdir(), "aseprite-mcp-export-layer-frame.png");
    try {
      await rm(pngPath, { force: true });
      await server.drawPixels({ input_path: spritePath, layer_name: "Art", pixels: [{ x: 0, y: 0, color: "#FF0000" }] });
      await server.createFrame({ input_path: spritePath });
      await server.drawPixels({ input_path: spritePath, layer_name: "Art", frame_index: 1, pixels: [{ x: 7, y: 7, color: "#00FF00" }] });
      await server.exportLayer({ input_path: spritePath, layer_name: "Art", output_path: pngPath, frame_index: 1 });
      assert.deepEqual(await readPng(pngPath), { width: 8, height: 8, pixels: ["7,7=#00FF00FF"] });
    } finally {
      await rm(pngPath, { force: true });
    }
  });
});

test("keeps indexed transparency for nonzero and zero transparent palette indices", { skip: !runIntegrationTests }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "aseprite-mcp-indexed-export-"));
  try {
    const sparsePath = join(directory, "sparse.aseprite");
    const backgroundPath = join(directory, "background.aseprite");
    await createIndexedSprite(sparsePath);
    await createIndexedBackground(backgroundPath);
    const sparseBefore = await readFile(sparsePath);

    await server.exportLayer({ input_path: sparsePath, layer_name: "Indexed Sparse", output_path: join(directory, "sparse.png") });
    await server.exportLayer({ input_path: backgroundPath, layer_name: "Background", output_path: join(directory, "background.png") });
    // The opaque index-0 "Layer 1" below covers the canvas; only the sparse layer's one pixel may export.
    const [sparsePixel] = (await server.inspectSprite({ input_path: sparsePath })).pixels.filter((pixel) => pixel.layer === "Indexed Sparse");
    assert.deepEqual(await readPng(join(directory, "sparse.png")), { width: 16, height: 16, pixels: [`5,5=${sparsePixel.color}`] });
    assert.deepEqual(await readPng(join(directory, "background.png")), {
      width: 2,
      height: 2,
      pixels: ["0,0=#FF0000FF", "1,0=#FF0000FF", "0,1=#FF0000FF", "1,1=#FF0000FF"],
    });
    assert.deepEqual(await readFile(sparsePath), sparseBefore);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("batch-exports full-canvas parts at their source positions, including hidden ones", { skip: !runIntegrationTests }, async () => {
  await withPortraitParts(async (spritePath, outputPath) => {
    const sourceBefore = await readFile(spritePath);
    const result = await server.exportLayers({
      input_path: spritePath,
      output_dir: dirname(outputPath("x")),
      layers: ["eyes_01", "eyes/eyes_02", "hair_back/hair_01", "hair_front"],
    });
    assert.deepEqual(result.exports.map(({ layerName, layerPath, outputPath: path }) => [layerName, layerPath, path]), [
      ["eyes_01", "eyes/eyes_01", outputPath("eyes_01.png")],
      ["eyes/eyes_02", "eyes/eyes_02", outputPath("eyes__eyes_02.png")],
      ["hair_back/hair_01", "hair_back/hair_01", outputPath("hair_back__hair_01.png")],
      ["hair_front", "hair_front", outputPath("hair_front.png")],
    ]);
    for (const entry of result.exports) assert.equal(entry.bytes, (await stat(entry.outputPath)).size);
    assert.deepEqual(await readPng(outputPath("eyes_01.png")), { width: 16, height: 16, pixels: ["5,6=#0000FFFF"] });
    assert.deepEqual(await readPng(outputPath("eyes__eyes_02.png")), { width: 16, height: 16, pixels: ["9,6=#00FF00FF"] });
    assert.deepEqual(await readPng(outputPath("hair_back__hair_01.png")), { width: 16, height: 16, pixels: ["2,2=#FFFF00FF"] });
    assert.deepEqual((await readPng(outputPath("hair_front.png"))).pixels, ["12,1=#00FF00FF", "13,1=#7F0080FF", "13,2=#FF0000FF"]);
    assert.deepEqual(await readFile(spritePath), sourceBefore);
  });
});

test("batch export resolves every layer before writing and only overwrites when asked", { skip: !runIntegrationTests }, async () => {
  await withPortraitParts(async (spritePath, outputPath) => {
    const outputDir = dirname(outputPath("x"));
    await assert.rejects(
      () => server.exportLayers({ input_path: spritePath, output_dir: outputDir, layers: ["eyes_01", "eyes/eyes_03"] }),
      /layer not found: eyes\/eyes_03/,
    );
    await assert.rejects(
      () => server.exportLayers({ input_path: spritePath, output_dir: outputDir, layers: ["eyes_01", "hair_01"] }),
      /layer target is ambiguous: hair_01/,
    );
    await assert.rejects(stat(outputPath("eyes_01.png")), { code: "ENOENT" });

    await server.exportLayers({ input_path: spritePath, output_dir: outputDir, layers: ["eyes_01"] });
    await assert.rejects(
      () => server.exportLayers({ input_path: spritePath, output_dir: outputDir, layers: ["eyes_02", "eyes_01"] }),
      /output_path already exists/,
    );
    await assert.rejects(stat(outputPath("eyes_02.png")), { code: "ENOENT" });

    await server.drawPixels({ input_path: spritePath, layer_name: "eyes/eyes_01", pixels: [{ x: 6, y: 6, color: "#0000FF" }] });
    await server.exportLayers({ input_path: spritePath, output_dir: outputDir, layers: ["eyes_01", "eyes_02"], overwrite: true });
    assert.deepEqual((await readPng(outputPath("eyes_01.png"))).pixels, ["5,6=#0000FFFF", "6,6=#0000FFFF"]);
    assert.deepEqual((await readPng(outputPath("eyes_02.png"))).pixels, ["9,6=#00FF00FF"]);
  });
});

test("exports a composite of only the listed layers without saving visibility changes", { skip: !runIntegrationTests }, async () => {
  await withPortraitParts(async (spritePath, outputPath) => {
    const sourceBefore = await readFile(spritePath);
    const layersBefore = (await server.inspectSprite({ input_path: spritePath })).layers;
    const result = await server.exportComposite({
      input_path: spritePath,
      output_path: outputPath("look.png"),
      layers: ["base", "eyes/eyes_02", "hair_back/hair_01"],
    });
    assert.deepEqual(result.layerPaths, ["base", "eyes/eyes_02", "hair_back/hair_01"]);
    assert.equal(result.bytes, (await stat(outputPath("look.png"))).size);
    // eyes_01 is visible in the source but not listed, so it is excluded; hidden eyes_02 is listed, so it renders.
    assert.deepEqual(await readPng(outputPath("look.png")), {
      width: 16,
      height: 16,
      pixels: ["0,0=#FFFFFFFF", "2,2=#FFFF00FF", "9,6=#00FF00FF", "15,15=#FFFFFFFF"],
    });
    assert.deepEqual((await server.inspectSprite({ input_path: spritePath })).layers, layersBefore);
    assert.deepEqual(await readFile(spritePath), sourceBefore);
  });
});

test("composite export stacks in sprite order and respects a listed group's child visibility", { skip: !runIntegrationTests }, async () => {
  await withPortraitParts(async (spritePath, outputPath) => {
    await server.exportComposite({ input_path: spritePath, output_path: outputPath("hair.png"), layers: ["hair_front", "hair_back/hair_01"] });
    assert.deepEqual((await readPng(outputPath("hair.png"))).pixels, ["12,1=#00FF00FF", "13,1=#7F0080FF", "2,2=#FFFF00FF", "13,2=#FF0000FF"]);
  });
});

test("composite export rejects bad layers and only overwrites when asked", { skip: !runIntegrationTests }, async () => {
  await withPortraitParts(async (spritePath, outputPath) => {
    await assert.rejects(
      () => server.exportComposite({ input_path: spritePath, output_path: outputPath("look.png"), layers: ["base", "nose_001"] }),
      /layer not found: nose_001/,
    );
    await assert.rejects(stat(outputPath("look.png")), { code: "ENOENT" });

    await server.exportComposite({ input_path: spritePath, output_path: outputPath("look.png"), layers: ["eyes_01"] });
    await assert.rejects(
      () => server.exportComposite({ input_path: spritePath, output_path: outputPath("look.png"), layers: ["eyes_02"] }),
      /output_path already exists/,
    );
    assert.deepEqual((await readPng(outputPath("look.png"))).pixels, ["5,6=#0000FFFF"]);
    await server.exportComposite({ input_path: spritePath, output_path: outputPath("look.png"), layers: ["eyes_02"], overwrite: true });
    assert.deepEqual((await readPng(outputPath("look.png"))).pixels, ["9,6=#00FF00FF"]);
  });
});

async function withGroupSprite(run) {
  const directory = await mkdtemp(join(tmpdir(), "aseprite-mcp-groups-"));
  try {
    const spritePath = join(directory, "character.aseprite");
    await server.createSprite({ width: 8, height: 8, output_path: spritePath });
    await run(spritePath);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("creates groups, nested groups, and parented layers and reports the hierarchy", { skip: !runIntegrationTests }, async () => {
  await withGroupSprite(async (spritePath) => {
    assert.deepEqual(
      await server.createGroup({ input_path: spritePath, group_name: "Character" }),
      { inputPath: spritePath, groupName: "Character", parentGroup: null, groupPath: "Character" },
    );
    assert.deepEqual(
      await server.createGroup({ input_path: spritePath, group_name: "Hair", parent_group: "Character" }),
      { inputPath: spritePath, groupName: "Hair", parentGroup: "Character", groupPath: "Character/Hair" },
    );
    assert.deepEqual(
      await server.createLayer({ input_path: spritePath, layer_name: "hair_001", parent_group: "Character/Hair" }),
      { inputPath: spritePath, layerName: "hair_001", parentGroup: "Character/Hair", layerPath: "Character/Hair/hair_001" },
    );
    assert.deepEqual(
      await server.createLayer({ input_path: spritePath, layer_name: "Loose" }),
      { inputPath: spritePath, layerName: "Loose", parentGroup: null, layerPath: "Loose" },
    );

    const { layers } = await server.inspectSprite({ input_path: spritePath });
    assert.deepEqual(
      layers.map(({ name, path, parent, type }) => ({ name, path, parent, type })),
      [
        { name: "Layer 1", path: "Layer 1", parent: null, type: "image" },
        { name: "Character", path: "Character", parent: null, type: "group" },
        { name: "Hair", path: "Character/Hair", parent: "Character", type: "group" },
        { name: "hair_001", path: "Character/Hair/hair_001", parent: "Character/Hair", type: "image" },
        { name: "Loose", path: "Loose", parent: null, type: "image" },
      ],
    );
  });
});

test("allows same-named layers in different groups and targets them only by path", { skip: !runIntegrationTests }, async () => {
  await withGroupSprite(async (spritePath) => {
    await server.createGroup({ input_path: spritePath, group_name: "Hair" });
    await server.createGroup({ input_path: spritePath, group_name: "Face" });
    await server.createLayer({ input_path: spritePath, layer_name: "variant_001", parent_group: "Hair" });
    await server.createLayer({ input_path: spritePath, layer_name: "variant_001", parent_group: "Face" });
    await assert.rejects(
      () => server.createLayer({ input_path: spritePath, layer_name: "variant_001", parent_group: "Hair" }),
      /layer already exists: Hair\/variant_001/,
    );

    const before = await readFile(spritePath);
    for (const operation of [
      () => server.drawPixels({ input_path: spritePath, layer_name: "variant_001", pixels: [{ x: 0, y: 0, color: "#FF0000" }] }),
      () => server.drawRectangle({ input_path: spritePath, layer_name: "variant_001", x: 0, y: 0, width: 1, height: 1, color: "#FF0000" }),
      () => server.replaceColor({ input_path: spritePath, layer_name: "variant_001", from_color: "#FF0000", to_color: "#00FF00" }),
      () => server.setLayerVisibility({ input_path: spritePath, layer_name: "variant_001", visible: false }),
      () => server.renameLayer({ input_path: spritePath, layer_name: "variant_001", new_name: "renamed" }),
      () => server.deleteLayer({ input_path: spritePath, layer_name: "variant_001" }),
    ]) {
      await assert.rejects(operation, /layer target is ambiguous: variant_001/);
    }
    assert.deepEqual(await readFile(spritePath), before);

    await server.drawPixels({ input_path: spritePath, layer_name: "Hair/variant_001", pixels: [{ x: 1, y: 1, color: "#FF0000" }] });
    await server.drawRectangle({ input_path: spritePath, layer_name: "Face/variant_001", x: 2, y: 2, width: 1, height: 1, color: "#0000FF" });
    await server.setLayerVisibility({ input_path: spritePath, layer_name: "Face/variant_001", visible: false });
    const inspected = await server.inspectSprite({ input_path: spritePath });
    assert.deepEqual(
      inspected.pixels.map(({ layer, layerPath, x, y, color }) => ({ layer, layerPath, x, y, color })),
      [{ layer: "variant_001", layerPath: "Hair/variant_001", x: 1, y: 1, color: "#FF0000FF" }],
    );
    assert.equal(inspected.layers.find((layer) => layer.path === "Face/variant_001").visible, false);
    assert.equal(inspected.layers.find((layer) => layer.path === "Hair/variant_001").visible, true);

    await server.renameLayer({ input_path: spritePath, layer_name: "Face/variant_001", new_name: "eyes_001" });
    await server.deleteLayer({ input_path: spritePath, layer_name: "Hair/variant_001" });
    assert.deepEqual(
      (await server.inspectSprite({ input_path: spritePath })).layers.map((layer) => layer.path),
      ["Layer 1", "Hair", "Face", "Face/eyes_001"],
    );
  });
});

test("moves existing layers between groups and the root, preserving pixels and visibility", { skip: !runIntegrationTests }, async () => {
  await withGroupSprite(async (spritePath) => {
    await server.drawPixels({ input_path: spritePath, layer_name: "Layer 1", pixels: [{ x: 1, y: 2, color: "#FF0000" }] });
    await server.createLayer({ input_path: spritePath, layer_name: "hidden" });
    await server.drawPixels({ input_path: spritePath, layer_name: "hidden", pixels: [{ x: 3, y: 3, color: "#00FF00" }] });
    await server.setLayerVisibility({ input_path: spritePath, layer_name: "hidden", visible: false });
    await server.createGroup({ input_path: spritePath, group_name: "Character" });
    await server.createGroup({ input_path: spritePath, group_name: "Hair", parent_group: "Character" });

    assert.deepEqual(
      await server.moveLayer({ input_path: spritePath, layer_name: "Layer 1", parent_group: "Character/Hair" }),
      { inputPath: spritePath, layerName: "Layer 1", parentGroup: "Character/Hair", layerPath: "Character/Hair/Layer 1" },
    );
    assert.deepEqual(
      await server.moveLayer({ input_path: spritePath, layer_name: "hidden", parent_group: "Hair" }),
      { inputPath: spritePath, layerName: "hidden", parentGroup: "Hair", layerPath: "Character/Hair/hidden" },
    );
    let inspected = await server.inspectSprite({ input_path: spritePath });
    assert.deepEqual(
      inspected.layers.map(({ path, parent, visible }) => ({ path, parent, visible })),
      [
        { path: "Character", parent: null, visible: true },
        { path: "Character/Hair", parent: "Character", visible: true },
        { path: "Character/Hair/Layer 1", parent: "Character/Hair", visible: true },
        { path: "Character/Hair/hidden", parent: "Character/Hair", visible: false },
      ],
    );
    assert.deepEqual(
      inspected.pixels.map(({ layerPath, x, y, color }) => ({ layerPath, x, y, color })),
      [{ layerPath: "Character/Hair/Layer 1", x: 1, y: 2, color: "#FF0000FF" }],
    );

    assert.deepEqual(
      await server.moveLayer({ input_path: spritePath, layer_name: "Character/Hair/hidden" }),
      { inputPath: spritePath, layerName: "Character/Hair/hidden", parentGroup: null, layerPath: "hidden" },
    );
    await server.setLayerVisibility({ input_path: spritePath, layer_name: "hidden", visible: true });
    inspected = await server.inspectSprite({ input_path: spritePath });
    assert.equal(inspected.layers.at(-1).path, "hidden");
    assert.deepEqual(
      inspected.pixels.find(({ layerPath }) => layerPath === "hidden"),
      { color: "#00FF00FF", layer: "hidden", layerPath: "hidden", x: 3, y: 3 },
    );
  });
});

test("leaves the stack and file untouched when a layer is already in the target parent", { skip: !runIntegrationTests }, async () => {
  await withGroupSprite(async (spritePath) => {
    await server.createGroup({ input_path: spritePath, group_name: "Hair" });
    await server.createLayer({ input_path: spritePath, layer_name: "hair_001", parent_group: "Hair" });
    await server.createLayer({ input_path: spritePath, layer_name: "hair_002", parent_group: "Hair" });
    await server.drawPixels({ input_path: spritePath, layer_name: "Layer 1", pixels: [{ x: 0, y: 0, color: "#FF0000" }] });
    const before = await readFile(spritePath);

    assert.deepEqual(
      await server.moveLayer({ input_path: spritePath, layer_name: "Hair/hair_001", parent_group: "Hair" }),
      { inputPath: spritePath, layerName: "Hair/hair_001", parentGroup: "Hair", layerPath: "Hair/hair_001" },
    );
    assert.deepEqual(
      await server.moveLayer({ input_path: spritePath, layer_name: "Layer 1" }),
      { inputPath: spritePath, layerName: "Layer 1", parentGroup: null, layerPath: "Layer 1" },
    );
    assert.deepEqual(await readFile(spritePath), before);
    assert.deepEqual(
      (await server.inspectSprite({ input_path: spritePath })).layers.map((layer) => layer.path),
      ["Layer 1", "Hair", "Hair/hair_001", "Hair/hair_002"],
    );
  });
});

test("rejects invalid layer moves without saving", { skip: !runIntegrationTests }, async () => {
  await withGroupSprite(async (spritePath) => {
    await server.createGroup({ input_path: spritePath, group_name: "Character" });
    await server.createGroup({ input_path: spritePath, group_name: "Hair", parent_group: "Character" });
    await server.createLayer({ input_path: spritePath, layer_name: "Layer 1", parent_group: "Character" });
    const before = await readFile(spritePath);
    await assert.rejects(
      () => server.moveLayer({ input_path: spritePath, layer_name: "Character", parent_group: "Character" }),
      /cannot move a group into itself or its descendants: Character/,
    );
    await assert.rejects(
      () => server.moveLayer({ input_path: spritePath, layer_name: "Character", parent_group: "Character/Hair" }),
      /cannot move a group into itself or its descendants: Character/,
    );
    await assert.rejects(
      () => server.moveLayer({ input_path: spritePath, layer_name: "Character/Layer 1" }),
      /layer already exists: Layer 1/,
    );
    await assert.rejects(
      () => server.moveLayer({ input_path: spritePath, layer_name: "Hair", parent_group: "Character/Layer 1" }),
      /parent_group is not a group: Character\/Layer 1/,
    );
    await assert.rejects(
      () => server.moveLayer({ input_path: spritePath, layer_name: "Missing", parent_group: "Character" }),
      /layer not found: Missing/,
    );
    assert.deepEqual(await readFile(spritePath), before);
  });
});

test("rejects missing or non-group parents and unmatched drawing paths without saving", { skip: !runIntegrationTests }, async () => {
  await withGroupSprite(async (spritePath) => {
    await server.createGroup({ input_path: spritePath, group_name: "Hair" });
    const before = await readFile(spritePath);
    await assert.rejects(
      () => server.createLayer({ input_path: spritePath, layer_name: "hair_001", parent_group: "Missing" }),
      /layer not found: Missing/,
    );
    await assert.rejects(
      () => server.createGroup({ input_path: spritePath, group_name: "Inner", parent_group: "Layer 1" }),
      /parent_group is not a group: Layer 1/,
    );
    await assert.rejects(
      () => server.createGroup({ input_path: spritePath, group_name: "Hair" }),
      /layer already exists: Hair/,
    );
    await assert.rejects(
      () => server.drawPixels({ input_path: spritePath, layer_name: "Hair/hair_404", pixels: [{ x: 0, y: 0, color: "#FF0000" }] }),
      /layer not found: Hair\/hair_404/,
    );
    await assert.rejects(
      () => server.fillRegion({ input_path: spritePath, layer_name: "Hair/hair_404", x: 0, y: 0, color: "#FF0000" }),
      /layer not found: Hair\/hair_404/,
    );
    await assert.rejects(
      () => server.drawPixels({ input_path: spritePath, layer_name: "Hair", pixels: [{ x: 0, y: 0, color: "#FF0000" }] }),
      /layer target is not an image: Hair/,
    );
    assert.deepEqual(await readFile(spritePath), before);
  });
});

test("rejects names containing the path separator and refuses colliding paths in existing files", { skip: !runIntegrationTests }, async () => {
  await withGroupSprite(async (spritePath) => {
    await server.createGroup({ input_path: spritePath, group_name: "Hair" });
    await server.createLayer({ input_path: spritePath, layer_name: "variant", parent_group: "Hair" });
    let before = await readFile(spritePath);
    await assert.rejects(
      () => server.createLayer({ input_path: spritePath, layer_name: "Hair/variant" }),
      /layer_name must not contain "\/"/,
    );
    await assert.rejects(
      () => server.createGroup({ input_path: spritePath, group_name: "Hair/variant" }),
      /group_name must not contain "\/"/,
    );
    await assert.rejects(
      () => server.renameLayer({ input_path: spritePath, layer_name: "Layer 1", new_name: "Hair/variant" }),
      /must not contain "\/"/,
    );
    assert.deepEqual(await readFile(spritePath), before);

    // A file edited outside the MCP may still hold a root group literally named "Hair/variant",
    // whose name collides with the Hair group's "variant" child path.
    await executeFile(process.env.ASEPRITE_PATH, [
      "--batch",
      "--script-param", `input_path=${spritePath}`,
      "--script-param", "group_name=Hair/variant",
      "--script-param", "layer_name=inner",
      "--script", CREATE_GROUPED_LAYER_SCRIPT,
    ]);
    before = await readFile(spritePath);
    for (const operation of [
      () => server.drawPixels({ input_path: spritePath, layer_name: "Hair/variant", pixels: [{ x: 0, y: 0, color: "#FF0000" }] }),
      () => server.setLayerVisibility({ input_path: spritePath, layer_name: "Hair/variant", visible: false }),
      () => server.deleteLayer({ input_path: spritePath, layer_name: "Hair/variant" }),
      () => server.createLayer({ input_path: spritePath, layer_name: "child", parent_group: "Hair/variant" }),
    ]) {
      await assert.rejects(operation, /layer target is ambiguous: Hair\/variant/);
    }
    assert.deepEqual(await readFile(spritePath), before);
  });
});
