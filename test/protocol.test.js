import assert from "node:assert/strict";
import { after, test } from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

let client;

function assertStrictSuccessSchema(schema, fields) {
  assert.equal(schema.type, "object");
  assert.equal(schema.additionalProperties, false);
  assert.equal(schema.properties.ok.const, true);
  assert.equal(schema.properties.ok.type, "boolean");
  assert.deepEqual(schema.required, ["ok", ...fields]);
  for (const field of fields) {
    assert.ok(schema.properties[field]);
  }
}

after(async () => {
  await client?.close();
});

test("advertises strict schemas and structured outputs for every public tool", async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["server.js"],
    cwd: process.cwd(),
    stderr: "pipe",
  });
  client = new Client({ name: "aseprite-mcp-protocol-test", version: "1.0.0" });
  await client.connect(transport);

  const { tools } = await client.listTools();
  assert.deepEqual(
    tools.map(({ name }) => name).sort(),
    [
      "create_frame",
      "create_group",
      "create_layer",
      "create_sprite",
      "create_tag",
      "delete_layer",
      "draw_line",
      "draw_pixels",
      "draw_rectangle",
      "erase_pixels",
      "export_composite",
      "export_layer",
      "export_layers",
      "export_png",
      "export_spritesheet",
      "fill_region",
      "inspect_sprite",
      "move_layer",
      "preview_sprite",
      "rename_layer",
      "replace_color",
      "set_frame_duration",
      "set_layer_visibility",
    ],
  );
  for (const tool of tools) {
    assert.equal(tool.inputSchema.additionalProperties, false, `${tool.name} input must be strict`);
  }

  const createSprite = tools.find(({ name }) => name === "create_sprite");
  assertStrictSuccessSchema(createSprite.outputSchema, ["output_path", "bytes"]);
  assert.equal(createSprite.outputSchema.properties.bytes.type, "integer");

  const drawPixels = tools.find(({ name }) => name === "draw_pixels");
  assertStrictSuccessSchema(drawPixels.outputSchema, ["input_path", "pixel_count", "layer_name"]);
  assert.equal(drawPixels.outputSchema.properties.pixel_count.type, "integer");
  assert.deepEqual(drawPixels.outputSchema.properties.layer_name.type, ["string", "null"]);
  const pixelSchema = drawPixels.inputSchema.properties.pixels.items;
  assert.equal(pixelSchema.additionalProperties, false);
  assert.equal(pixelSchema.properties.color.pattern, "^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$");
  assert.equal(drawPixels.inputSchema.properties.layer_name.minLength, 1);
  assert.equal(drawPixels.inputSchema.properties.layer_name.maxLength, 128);

  const printablePattern = "^[^\\u0000-\\u001f\\u007f-\\u009f]+$";
  // Selectors may be slash-separated group paths.
  const layerSelectorSchemas = [
    drawPixels,
    tools.find(({ name }) => name === "rename_layer"),
    tools.find(({ name }) => name === "delete_layer"),
    tools.find(({ name }) => name === "set_layer_visibility"),
  ].map((tool) => tool.inputSchema.properties.layer_name);
  for (const schema of layerSelectorSchemas) {
    assert.equal(schema.maxLength, 128);
    assert.equal(schema.pattern, printablePattern);
  }
  // Names written to the sprite must not contain the "/" path separator.
  const newNameSchemas = [
    tools.find(({ name }) => name === "create_layer").inputSchema.properties.layer_name,
    tools.find(({ name }) => name === "create_group").inputSchema.properties.group_name,
    tools.find(({ name }) => name === "rename_layer").inputSchema.properties.new_name,
  ];
  for (const schema of newNameSchemas) {
    assert.equal(schema.maxLength, 128);
    assert.deepEqual(schema.allOf.map(({ pattern }) => pattern), [printablePattern, "^[^/]+$"]);
  }
  assert.deepEqual(
    tools.find(({ name }) => name === "rename_layer").inputSchema.properties.new_name,
    tools.find(({ name }) => name === "create_layer").inputSchema.properties.layer_name,
  );

  for (const toolName of ["draw_rectangle", "draw_line", "erase_pixels", "fill_region"]) {
    const tool = tools.find(({ name }) => name === toolName);
    assertStrictSuccessSchema(tool.outputSchema, ["input_path", "pixel_count", "layer_name"]);
    assert.equal(tool.outputSchema.properties.pixel_count.type, "integer");
    assert.deepEqual(tool.outputSchema.properties.layer_name.type, ["string", "null"]);
  }
  assert.equal(tools.find(({ name }) => name === "draw_rectangle").inputSchema.properties.color.pattern, "^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$");
  assert.equal(tools.find(({ name }) => name === "erase_pixels").inputSchema.properties.pixels.items.additionalProperties, false);

  const createFrame = tools.find(({ name }) => name === "create_frame");
  assertStrictSuccessSchema(createFrame.outputSchema, ["input_path", "frame_index", "frame_count"]);
  assert.equal(createFrame.inputSchema.properties.source_frame.type, "integer");
  assert.equal(createFrame.inputSchema.properties.source_frame.minimum, 0);
  const setFrameDuration = tools.find(({ name }) => name === "set_frame_duration");
  assertStrictSuccessSchema(setFrameDuration.outputSchema, ["input_path", "frame_index", "duration_ms"]);
  assert.deepEqual(setFrameDuration.inputSchema.required.sort(), ["duration_ms", "frame_index", "input_path"]);
  assert.equal(setFrameDuration.inputSchema.properties.duration_ms.type, "integer");
  assert.equal(setFrameDuration.inputSchema.properties.duration_ms.minimum, 1);
  assert.equal(setFrameDuration.inputSchema.properties.duration_ms.maximum, 65535);
  const createTag = tools.find(({ name }) => name === "create_tag");
  assertStrictSuccessSchema(createTag.outputSchema, ["input_path", "name", "from_frame", "to_frame", "direction"]);
  assert.deepEqual(createTag.inputSchema.required.sort(), ["from_frame", "input_path", "name", "to_frame"]);
  assert.deepEqual(createTag.inputSchema.properties.direction.enum, ["forward", "reverse", "pingpong", "pingpong_reverse"]);
  for (const toolName of ["draw_pixels", "draw_rectangle", "draw_line", "erase_pixels", "fill_region", "inspect_sprite", "preview_sprite", "export_layer", "export_layers", "export_composite"]) {
    const frameIndex = tools.find(({ name }) => name === toolName).inputSchema.properties.frame_index;
    assert.equal(frameIndex.type, "integer", `${toolName} must accept frame_index`);
    assert.equal(frameIndex.minimum, 0);
  }

  const exportPng = tools.find(({ name }) => name === "export_png");
  assertStrictSuccessSchema(exportPng.outputSchema, ["input_path", "output_path", "bytes"]);
  assert.equal(exportPng.outputSchema.properties.bytes.type, "integer");
  const exportSpritesheet = tools.find(({ name }) => name === "export_spritesheet");
  assert.deepEqual(exportSpritesheet.inputSchema, exportPng.inputSchema);
  assertStrictSuccessSchema(exportSpritesheet.outputSchema, ["input_path", "output_path", "bytes", "data_path", "frame_count"]);
  const previewSprite = tools.find(({ name }) => name === "preview_sprite");
  assertStrictSuccessSchema(previewSprite.outputSchema, ["input_path", "frame_index", "scale", "width", "height"]);
  assert.equal(previewSprite.inputSchema.properties.scale.minimum, 1);
  assert.equal(previewSprite.inputSchema.properties.scale.maximum, 16);
  const exportLayer = tools.find(({ name }) => name === "export_layer");
  assertStrictSuccessSchema(exportLayer.outputSchema, ["input_path", "layer_name", "layer_path", "frame_index", "output_path", "bytes"]);
  assert.deepEqual(exportLayer.inputSchema.required.sort(), ["input_path", "layer_name", "output_path"]);
  const exportLayers = tools.find(({ name }) => name === "export_layers");
  assertStrictSuccessSchema(exportLayers.outputSchema, ["input_path", "output_dir", "frame_index", "exports"]);
  assert.deepEqual(exportLayers.inputSchema.required.sort(), ["input_path", "layers", "output_dir"]);
  assert.equal(exportLayers.inputSchema.properties.overwrite.type, "boolean");
  const exportComposite = tools.find(({ name }) => name === "export_composite");
  assertStrictSuccessSchema(exportComposite.outputSchema, ["input_path", "layers", "layer_paths", "frame_index", "output_path", "bytes"]);
  assert.deepEqual(exportComposite.inputSchema.required.sort(), ["input_path", "layers", "output_path"]);
  assert.equal(exportComposite.inputSchema.properties.overwrite.type, "boolean");

  const inspectSprite = tools.find(({ name }) => name === "inspect_sprite");
  assert.ok(inspectSprite.outputSchema.properties.composite_grid);
  assert.ok(inspectSprite.outputSchema.properties.composite_grid_legend);
  assert.ok(inspectSprite.outputSchema.properties.composite_grid_omitted);
  assert.ok(inspectSprite.outputSchema.properties.composite_warnings);
  assert.ok(inspectSprite.outputSchema.properties.colors);
  assert.ok(inspectSprite.outputSchema.properties.frames);
  assert.equal(inspectSprite.outputSchema.properties.tags.items.additionalProperties, false);
  assert.deepEqual(inspectSprite.outputSchema.properties.tags.items.properties.direction.enum, ["forward", "reverse", "pingpong", "pingpong_reverse"]);
  assert.ok(inspectSprite.outputSchema.properties.layers.items.properties.hasCel);
  assert.equal(inspectSprite.outputSchema.properties.layers.items.properties.path.type, "string");
  assert.deepEqual(inspectSprite.outputSchema.properties.layers.items.properties.parent.type, ["string", "null"]);
  assert.equal(inspectSprite.outputSchema.properties.pixels.items.properties.layerPath.type, "string");

  const replaceColor = tools.find(({ name }) => name === "replace_color");
  assertStrictSuccessSchema(replaceColor.outputSchema, ["input_path", "pixel_count", "layer_name"]);
  assert.equal(replaceColor.inputSchema.properties.from_color.pattern, "^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$");
  assert.equal(replaceColor.inputSchema.properties.to_color.pattern, "^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$");

  const createLayer = tools.find(({ name }) => name === "create_layer");
  assertStrictSuccessSchema(createLayer.outputSchema, ["input_path", "layer_name", "parent_group", "layer_path"]);
  assert.deepEqual(createLayer.outputSchema.properties.parent_group.type, ["string", "null"]);

  const createGroup = tools.find(({ name }) => name === "create_group");
  assertStrictSuccessSchema(createGroup.outputSchema, ["input_path", "group_name", "parent_group", "group_path"]);
  assert.deepEqual(createGroup.inputSchema.required.sort(), ["group_name", "input_path"]);
  assert.deepEqual(
    createGroup.inputSchema.properties.parent_group,
    createLayer.inputSchema.properties.parent_group,
  );

  const moveLayer = tools.find(({ name }) => name === "move_layer");
  assertStrictSuccessSchema(moveLayer.outputSchema, ["input_path", "layer_name", "parent_group", "layer_path"]);
  assert.deepEqual(moveLayer.outputSchema.properties.parent_group.type, ["string", "null"]);
  assert.deepEqual(moveLayer.inputSchema.required.sort(), ["input_path", "layer_name"]);
  assert.deepEqual(moveLayer.inputSchema.properties.parent_group, createLayer.inputSchema.properties.parent_group);

  const renameLayer = tools.find(({ name }) => name === "rename_layer");
  assertStrictSuccessSchema(renameLayer.outputSchema, ["input_path", "layer_name", "new_name"]);

  const deleteLayer = tools.find(({ name }) => name === "delete_layer");
  assertStrictSuccessSchema(deleteLayer.outputSchema, ["input_path", "layer_name"]);

  const setLayerVisibility = tools.find(({ name }) => name === "set_layer_visibility");
  assertStrictSuccessSchema(setLayerVisibility.outputSchema, ["input_path", "layer_name", "visible"]);
  assert.equal(setLayerVisibility.inputSchema.properties.visible.type, "boolean");

  const invalidCreate = await client.callTool({
    name: "create_sprite",
    arguments: { width: 16, height: 16, output_path: "invalid.aseprite" },
  });
  assert.equal(invalidCreate.isError, true);
  const errorContent = JSON.parse(invalidCreate.content[0].text);
  assert.equal(errorContent.ok, false);
  assert.match(errorContent.error.message, /output_path must be an absolute path/);

  const invalidSchema = await client.callTool({
    name: "create_sprite",
    arguments: { width: 0, height: 16, output_path: "/tmp/invalid.aseprite" },
  });
  assert.equal(invalidSchema.isError, true);
  assert.match(invalidSchema.content[0].text, /MCP error -32602: Input validation error/);

  const unexpectedInput = await client.callTool({
    name: "draw_pixels",
    arguments: {
      input_path: "/tmp/invalid.aseprite",
      pixels: [{ x: 1, y: 2, color: "#FF0000", unexpected: true }],
    },
  });
  assert.equal(unexpectedInput.isError, true);
  assert.match(unexpectedInput.content[0].text, /Unrecognized key: "unexpected"/);

  const unexpectedLayerInput = await client.callTool({
    name: "create_layer",
    arguments: {
      input_path: "/tmp/invalid.aseprite",
      layer_name: "Outline",
      unexpected: true,
    },
  });
  assert.equal(unexpectedLayerInput.isError, true);
  assert.match(unexpectedLayerInput.content[0].text, /Unrecognized key: "unexpected"/);
});
