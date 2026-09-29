import assert from "node:assert/strict";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { tmpdir } from "node:os";

import * as server from "../server.js";

const {
  validateCreateLayerInput,
  validateCreateSpriteInput,
  validateDeleteLayerInput,
  validateDrawLineInput,
  validateDrawPixelsInput,
  validateDrawRectangleInput,
  validateErasePixelsInput,
  validateExportPngInput,
  validateFillRegionInput,
  validateReplaceColorInput,
  validateRenameLayerInput,
  validateSetLayerVisibilityInput,
} = server;
const testSpritePath = join(tmpdir(), "aseprite-mcp-test.aseprite");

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

test("validates an absolute .aseprite input and new .png output for export", () => {
  assert.deepEqual(
    validateExportPngInput({
      input_path: testSpritePath,
      output_path: "/tmp/aseprite-mcp-test.png",
    }),
    { inputPath: testSpritePath, outputPath: "/tmp/aseprite-mcp-test.png" },
  );
});

test("rejects unsafe PNG export paths", () => {
  assert.throws(
    () => validateExportPngInput({ input_path: "sprite.aseprite", output_path: "/tmp/export.png" }),
    /input_path must be an absolute path/,
  );
  assert.throws(
    () => validateExportPngInput({ input_path: testSpritePath, output_path: "export.png" }),
    /output_path must be an absolute path/,
  );
  assert.throws(
    () => validateExportPngInput({ input_path: testSpritePath, output_path: "/tmp/export.jpg" }),
    /output_path must end with .png/,
  );
});

test("uses the create schema to reject unknown input fields", () => {
  assert.throws(
    () => validateCreateSpriteInput({
      width: 16,
      height: 16,
      output_path: testSpritePath,
      unexpected: true,
    }),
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

test("validates a palette color replacement request", () => {
  assert.deepEqual(
    validateReplaceColorInput({
      input_path: testSpritePath,
      from_color: "#FF0000",
      to_color: "#00FF0080",
      layer_name: "Artwork",
    }),
    {
      inputPath: testSpritePath,
      fromColor: "#FF0000",
      toColor: "#00FF0080",
      layerName: "Artwork",
    },
  );
});

test("rejects malformed and unknown palette replacement input", () => {
  assert.throws(
    () => validateReplaceColorInput({
      input_path: testSpritePath,
      from_color: "red",
      to_color: "#00FF00",
    }),
    /color must be #RRGGBB or #RRGGBBAA/,
  );
  assert.throws(
    () => validateReplaceColorInput({
      input_path: testSpritePath,
      from_color: "#FF0000",
      to_color: "#00FF00",
      unexpected: true,
    }),
  );
});

test("rejects malformed pixels and invalid hex colors", () => {
  assert.throws(
    () => validateDrawPixelsInput({
      input_path: "/tmp/a.aseprite",
      pixels: [{ x: 1, y: 2, color: "red" }],
    }),
    /color must be #RRGGBB or #RRGGBBAA/,
  );
  assert.throws(
    () => validateDrawPixelsInput({
      input_path: "/tmp/a.aseprite",
      pixels: [],
    }),
    /pixels must be a non-empty array/,
  );
  assert.throws(
    () => validateDrawPixelsInput({
      input_path: "/tmp/a.aseprite",
      pixels: [{ x: 1, y: 2, color: "#FF0000", unexpected: true }],
    }),
  );
});

test("validates compact drawing primitive inputs", () => {
  assert.deepEqual(
    validateDrawRectangleInput({
      input_path: testSpritePath,
      x: 1,
      y: 2,
      width: 3,
      height: 4,
      color: "#FF000080",
      layer_name: "Artwork",
    }),
    { inputPath: testSpritePath, x: 1, y: 2, width: 3, height: 4, color: "#FF000080", layerName: "Artwork" },
  );
  assert.deepEqual(
    validateDrawLineInput({ input_path: testSpritePath, x1: 1, y1: 2, x2: 4, y2: 5, color: "#00FF00" }),
    { inputPath: testSpritePath, x1: 1, y1: 2, x2: 4, y2: 5, color: "#00FF00", layerName: undefined },
  );
  assert.deepEqual(
    validateErasePixelsInput({ input_path: testSpritePath, pixels: [{ x: 1, y: 2 }], layer_name: "Artwork" }),
    { inputPath: testSpritePath, pixels: [{ x: 1, y: 2 }], layerName: "Artwork" },
  );
  assert.deepEqual(
    validateFillRegionInput({ input_path: testSpritePath, x: 1, y: 2, color: "#0000FF" }),
    { inputPath: testSpritePath, x: 1, y: 2, color: "#0000FF", layerName: undefined },
  );
});

test("rejects unsafe compact drawing primitive inputs", () => {
  assert.throws(
    () => validateDrawRectangleInput({ input_path: testSpritePath, x: 0, y: 0, width: 4097, height: 1, color: "#FFFFFF" }),
    /rectangle must cover at most 4096 pixels/,
  );
  assert.throws(
    () => validateDrawRectangleInput({ input_path: testSpritePath, x: 0, y: 0, width: 65, height: 64, color: "#FFFFFF" }),
    /rectangle must cover at most 4096 pixels/,
  );
  assert.throws(
    () => validateDrawLineInput({ input_path: testSpritePath, x1: 0.5, y1: 0, x2: 1, y2: 1, color: "#FFFFFF" }),
    /x1 must be an integer/,
  );
  assert.throws(
    () => validateErasePixelsInput({ input_path: testSpritePath, pixels: [{ x: 1, y: 2, color: "#000000" }] }),
  );
  assert.throws(
    () => validateFillRegionInput({ input_path: testSpritePath, x: 1, y: 2, color: "blue" }),
    /color must be #RRGGBB or #RRGGBBAA/,
  );
  assert.throws(
    () => validateFillRegionInput({ input_path: testSpritePath, x: 1, y: 2, color: "#FFFFFF", unexpected: true }),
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
  assert.throws(
    () => server.validateInspectSpriteInput({ input_path: testSpritePath, unexpected: true }),
  );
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

test("validates strict layer operation inputs", () => {
  const create = validateCreateLayerInput({
    input_path: testSpritePath,
    layer_name: "Outline",
  });
  assert.deepEqual(create, { inputPath: testSpritePath, layerName: "Outline" });

  const rename = validateRenameLayerInput({
    input_path: testSpritePath,
    layer_name: "Outline",
    new_name: "Base",
  });
  assert.deepEqual(rename, { inputPath: testSpritePath, layerName: "Outline", newName: "Base" });

  const remove = validateDeleteLayerInput({
    input_path: testSpritePath,
    layer_name: "Base",
  });
  assert.deepEqual(remove, { inputPath: testSpritePath, layerName: "Base" });

  const visibility = validateSetLayerVisibilityInput({
    input_path: testSpritePath,
    layer_name: "Base",
    visible: false,
  });
  assert.deepEqual(visibility, { inputPath: testSpritePath, layerName: "Base", visible: false });
});

test("rejects malformed, incomplete, and unknown layer operation inputs", () => {
  assert.throws(
    () => validateCreateLayerInput({ input_path: testSpritePath, layer_name: "" }),
    /layer_name must be a non-empty printable string up to 128 characters/,
  );
  assert.throws(
    () => validateRenameLayerInput({ input_path: testSpritePath, layer_name: "Base" }),
  );
  assert.throws(
    () => validateSetLayerVisibilityInput({ input_path: testSpritePath, layer_name: "Base", visible: "false" }),
  );
  assert.throws(
    () => validateDeleteLayerInput({ input_path: testSpritePath, layer_name: "Base", unexpected: true }),
  );
  assert.throws(
    () => validateCreateLayerInput({ input_path: testSpritePath, layer_name: "Base\u007F" }),
    /layer_name must be a non-empty printable string up to 128 characters/,
  );
  assert.throws(
    () => validateRenameLayerInput({ input_path: testSpritePath, layer_name: "Base", new_name: "Shading\u0085" }),
    /layer_name must be a non-empty printable string up to 128 characters/,
  );
});

test("uses identical layer-name validation for drawing and layer operations", () => {
  const validators = [
    ["draw_pixels", (layerName) => validateDrawPixelsInput({ input_path: testSpritePath, pixels: [{ x: 0, y: 0, color: "#000000" }], layer_name: layerName })],
    ["create_layer", (layerName) => validateCreateLayerInput({ input_path: testSpritePath, layer_name: layerName })],
    ["rename_layer layer_name", (layerName) => validateRenameLayerInput({ input_path: testSpritePath, layer_name: layerName, new_name: "Renamed" })],
    ["rename_layer new_name", (layerName) => validateRenameLayerInput({ input_path: testSpritePath, layer_name: "Existing", new_name: layerName })],
    ["delete_layer", (layerName) => validateDeleteLayerInput({ input_path: testSpritePath, layer_name: layerName })],
    ["set_layer_visibility", (layerName) => validateSetLayerVisibilityInput({ input_path: testSpritePath, layer_name: layerName, visible: true })],
  ];
  const error = /layer_name must be a non-empty printable string up to 128 characters/;

  for (const [, validate] of validators) {
    assert.doesNotThrow(() => validate("Artwork 1"));
    for (const invalidName of ["", "A".repeat(129), "Base\u0001", "Base\u0085"]) {
      assert.throws(() => validate(invalidName), error);
    }
  }
});
