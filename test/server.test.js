import assert from "node:assert/strict";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { tmpdir } from "node:os";

import * as server from "../server.js";

const {
  validateCreateLayerInput,
  validateCreateGroupInput,
  validateCreateFrameInput,
  validateCreateTagInput,
  validateCreateSpriteInput,
  validateDeleteLayerInput,
  validateDrawLineInput,
  validateDrawPixelsInput,
  validateDrawRectangleInput,
  validateErasePixelsInput,
  validateMoveLayerInput,
  validateExportCompositeInput,
  validateExportLayerInput,
  validateExportLayersInput,
  validateExportPngInput,
  validateFillRegionInput,
  validateReplaceColorInput,
  validateRenameLayerInput,
  validateSetFrameDurationInput,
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

test("validates a layer export request with the PNG export path rules", () => {
  assert.deepEqual(
    validateExportLayerInput({ input_path: testSpritePath, layer_name: "eyes/eyes_01", output_path: "/tmp/eyes_01.png" }),
    { inputPath: testSpritePath, outputPath: "/tmp/eyes_01.png", layerName: "eyes/eyes_01", frameIndex: 0 },
  );
  assert.equal(
    validateExportLayerInput({ input_path: testSpritePath, layer_name: "Base", output_path: "/tmp/base.png", frame_index: 2 }).frameIndex,
    2,
  );
  assert.throws(
    () => validateExportLayerInput({ input_path: "sprite.aseprite", layer_name: "Base", output_path: "/tmp/base.png" }),
    /input_path must be an absolute path/,
  );
  assert.throws(
    () => validateExportLayerInput({ input_path: testSpritePath, layer_name: "Base", output_path: "base.png" }),
    /output_path must be an absolute path/,
  );
  assert.throws(
    () => validateExportLayerInput({ input_path: testSpritePath, layer_name: "Base", output_path: "/tmp/base.aseprite" }),
    /output_path must end with .png/,
  );
  assert.throws(
    () => validateExportLayerInput({ input_path: testSpritePath, output_path: "/tmp/base.png" }),
    /layer_name must be a non-empty printable string up to 128 characters/,
  );
  assert.throws(
    () => validateExportLayerInput({ input_path: testSpritePath, layer_name: "Base", output_path: "/tmp/base.png", unexpected: true }),
    /Unrecognized key: "unexpected"/,
  );
});

test("validates a batch layer export and derives one PNG per layer in output_dir", () => {
  assert.deepEqual(
    validateExportLayersInput({ input_path: testSpritePath, output_dir: "/tmp/parts", layers: ["hair_001", "hair_back/hair_01"] }),
    {
      inputPath: testSpritePath,
      outputDir: "/tmp/parts",
      exports: [
        { layerName: "hair_001", outputPath: "/tmp/parts/hair_001.png" },
        { layerName: "hair_back/hair_01", outputPath: "/tmp/parts/hair_back__hair_01.png" },
      ],
      frameIndex: 0,
      overwrite: false,
    },
  );
  assert.equal(validateExportLayersInput({ input_path: testSpritePath, output_dir: "/tmp/parts", layers: ["Base"], overwrite: true }).overwrite, true);
  assert.deepEqual(
    validateExportLayersInput({ input_path: testSpritePath, output_dir: "/tmp/parts", layers: ["hair\\back", "..\\..\\evil", ".."] }).exports.map(({ outputPath }) => outputPath),
    ["/tmp/parts/hair__back.png", "/tmp/parts/..__..__evil.png", "/tmp/parts/...png"],
  );
  assert.throws(
    () => validateExportLayersInput({ input_path: testSpritePath, output_dir: "parts", layers: ["Base"] }),
    /output_dir must be an absolute path/,
  );
  assert.throws(
    () => validateExportLayersInput({ input_path: "sprite.aseprite", output_dir: "/tmp/parts", layers: ["Base"] }),
    /input_path must be an absolute path/,
  );
  assert.throws(
    () => validateExportLayersInput({ input_path: testSpritePath, output_dir: "/tmp/parts", layers: ["Hair", "hair"] }),
    /layers Hair and hair would both export to \/tmp\/parts\/hair.png/,
  );
  assert.throws(
    () => validateExportLayersInput({ input_path: testSpritePath, output_dir: "/tmp/parts", layers: ["Base"], overwrite: "yes" }),
    /overwrite must be a boolean/,
  );
});

test("validates a composite export with the PNG export path rules", () => {
  assert.deepEqual(
    validateExportCompositeInput({ input_path: testSpritePath, output_path: "/tmp/look.png", layers: ["base", "eyes/eyes_01"], frame_index: 1 }),
    { inputPath: testSpritePath, outputPath: "/tmp/look.png", layers: ["base", "eyes/eyes_01"], frameIndex: 1, overwrite: false },
  );
  assert.throws(
    () => validateExportCompositeInput({ input_path: testSpritePath, output_path: "/tmp/look.jpg", layers: ["base"] }),
    /output_path must end with .png/,
  );
});

test("rejects empty, duplicate, oversized, and invalid layer lists for multi-layer exports", () => {
  const validators = [
    (layers) => validateExportLayersInput({ input_path: testSpritePath, output_dir: "/tmp/parts", layers }),
    (layers) => validateExportCompositeInput({ input_path: testSpritePath, output_path: "/tmp/look.png", layers }),
  ];
  const listError = /layers must be a non-empty array of unique layer names with at most 256 items/;
  for (const validate of validators) {
    for (const layers of [[], ["Base", "Base"], Array.from({ length: 257 }, (_, index) => `layer_${index}`), "Base", undefined]) {
      assert.throws(() => validate(layers), listError);
    }
    for (const invalidName of ["", "A".repeat(129), "Base\u0001"]) {
      assert.throws(() => validate([invalidName]), /each layers entry must be a non-empty printable string up to 128 characters/);
    }
  }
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
    { inputPath: testSpritePath, x: 1, y: 2, width: 3, height: 4, color: "#FF000080", layerName: "Artwork", frameIndex: 0 },
  );
  assert.deepEqual(
    validateDrawLineInput({ input_path: testSpritePath, x1: 1, y1: 2, x2: 4, y2: 5, color: "#00FF00" }),
    { inputPath: testSpritePath, x1: 1, y1: 2, x2: 4, y2: 5, color: "#00FF00", layerName: undefined, frameIndex: 0 },
  );
  assert.deepEqual(
    validateErasePixelsInput({ input_path: testSpritePath, pixels: [{ x: 1, y: 2 }], layer_name: "Artwork" }),
    { inputPath: testSpritePath, pixels: [{ x: 1, y: 2 }], layerName: "Artwork", frameIndex: 0 },
  );
  assert.deepEqual(
    validateFillRegionInput({ input_path: testSpritePath, x: 1, y: 2, color: "#0000FF" }),
    { inputPath: testSpritePath, x: 1, y: 2, color: "#0000FF", layerName: undefined, frameIndex: 0 },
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
    frameIndex: 0,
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

  assert.deepEqual(
    validateCreateLayerInput({ input_path: testSpritePath, layer_name: "hair_001", parent_group: "Character/Hair" }),
    { inputPath: testSpritePath, layerName: "hair_001", parentGroup: "Character/Hair" },
  );
  assert.deepEqual(
    validateCreateGroupInput({ input_path: testSpritePath, group_name: "Hair" }),
    { inputPath: testSpritePath, groupName: "Hair" },
  );
  assert.deepEqual(
    validateCreateGroupInput({ input_path: testSpritePath, group_name: "Hair", parent_group: "Character" }),
    { inputPath: testSpritePath, groupName: "Hair", parentGroup: "Character" },
  );
  assert.deepEqual(
    validateMoveLayerInput({ input_path: testSpritePath, layer_name: "hair_001", parent_group: "Character/Hair" }),
    { inputPath: testSpritePath, layerName: "hair_001", parentGroup: "Character/Hair" },
  );
  assert.deepEqual(
    validateMoveLayerInput({ input_path: testSpritePath, layer_name: "Character/Hair/hair_001" }),
    { inputPath: testSpritePath, layerName: "Character/Hair/hair_001" },
  );
});

test("rejects the path separator in new names but accepts it in selectors", () => {
  const separatorError = /must not contain "\/" because it separates group paths/;
  assert.throws(() => validateCreateLayerInput({ input_path: testSpritePath, layer_name: "Hair/variant" }), /layer_name must not contain/);
  assert.throws(() => validateCreateGroupInput({ input_path: testSpritePath, group_name: "Hair/Back" }), /group_name must not contain/);
  assert.throws(() => validateRenameLayerInput({ input_path: testSpritePath, layer_name: "variant", new_name: "Hair/variant" }), separatorError);

  assert.doesNotThrow(() => validateCreateLayerInput({ input_path: testSpritePath, layer_name: "variant", parent_group: "Character/Hair" }));
  assert.doesNotThrow(() => validateCreateGroupInput({ input_path: testSpritePath, group_name: "Back", parent_group: "Character/Hair" }));
  assert.doesNotThrow(() => validateRenameLayerInput({ input_path: testSpritePath, layer_name: "Hair/variant", new_name: "variant_002" }));
  assert.doesNotThrow(() => validateDeleteLayerInput({ input_path: testSpritePath, layer_name: "Hair/variant" }));
  assert.doesNotThrow(() => validateSetLayerVisibilityInput({ input_path: testSpritePath, layer_name: "Hair/variant", visible: false }));
  assert.doesNotThrow(() => validateDrawPixelsInput({ input_path: testSpritePath, pixels: [{ x: 0, y: 0, color: "#000000" }], layer_name: "Hair/variant" }));
  assert.doesNotThrow(() => validateExportLayerInput({ input_path: testSpritePath, layer_name: "Hair/variant", output_path: "/tmp/layer.png" }));
});

test("validates group and parent names like layer names", () => {
  for (const invalidName of ["", "A".repeat(129), "Hair\u0001", "Hair\u0085"]) {
    assert.throws(
      () => validateCreateGroupInput({ input_path: testSpritePath, group_name: invalidName }),
      /group_name must be a non-empty printable string up to 128 characters/,
    );
    assert.throws(
      () => validateCreateGroupInput({ input_path: testSpritePath, group_name: "Hair", parent_group: invalidName }),
      /parent_group must be a non-empty printable string up to 128 characters/,
    );
    assert.throws(
      () => validateCreateLayerInput({ input_path: testSpritePath, layer_name: "hair_001", parent_group: invalidName }),
      /parent_group must be a non-empty printable string up to 128 characters/,
    );
    assert.throws(
      () => validateMoveLayerInput({ input_path: testSpritePath, layer_name: "hair_001", parent_group: invalidName }),
      /parent_group must be a non-empty printable string up to 128 characters/,
    );
  }
  assert.throws(() => validateMoveLayerInput({ input_path: testSpritePath, layer_name: "hair_001", new_name: "x" }));
  assert.throws(() => validateMoveLayerInput({ input_path: "relative.aseprite", layer_name: "hair_001" }), /input_path must be an absolute path/);
  assert.throws(() => validateMoveLayerInput({ input_path: "/tmp/sprite.png", layer_name: "hair_001" }), /input_path must end with .aseprite/);
  assert.throws(() => validateCreateGroupInput({ input_path: testSpritePath, layer_name: "Hair" }));
  assert.throws(() => validateCreateGroupInput({ input_path: "relative.aseprite", group_name: "Hair" }), /input_path must be an absolute path/);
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
    ["export_layer", (layerName) => validateExportLayerInput({ input_path: testSpritePath, layer_name: layerName, output_path: "/tmp/layer.png" })],
  ];
  const error = /layer_name must be a non-empty printable string up to 128 characters/;

  for (const [, validate] of validators) {
    assert.doesNotThrow(() => validate("Artwork 1"));
    for (const invalidName of ["", "A".repeat(129), "Base\u0001", "Base\u0085"]) {
      assert.throws(() => validate(invalidName), error);
    }
  }
});

test("accepts an explicit frame_index for every frame-aware tool", () => {
  const pixels = [{ x: 1, y: 2, color: "#FF0000" }];
  assert.equal(validateDrawPixelsInput({ input_path: testSpritePath, pixels, frame_index: 1 }).frameIndex, 1);
  assert.equal(validateDrawPixelsInput({ input_path: testSpritePath, pixels }).frameIndex, 0);
  assert.deepEqual(
    validateFillRegionInput({ input_path: testSpritePath, x: 1, y: 2, color: "#0000FF", frame_index: 3 }),
    { inputPath: testSpritePath, x: 1, y: 2, color: "#0000FF", layerName: undefined, frameIndex: 3 },
  );
  assert.equal(server.validateInspectSpriteInput({ input_path: testSpritePath, frame_index: 2 }).frameIndex, 2);
});

test("rejects negative, fractional, and non-numeric frame indices", () => {
  const validators = [
    [validateDrawPixelsInput, { pixels: [{ x: 1, y: 2, color: "#FF0000" }] }],
    [validateDrawRectangleInput, { x: 0, y: 0, width: 1, height: 1, color: "#FF0000" }],
    [validateDrawLineInput, { x1: 0, y1: 0, x2: 1, y2: 1, color: "#FF0000" }],
    [validateErasePixelsInput, { pixels: [{ x: 1, y: 2 }] }],
    [validateFillRegionInput, { x: 1, y: 2, color: "#FF0000" }],
    [server.validateInspectSpriteInput, {}],
    [validateExportLayerInput, { layer_name: "Base", output_path: "/tmp/base.png" }],
    [validateExportLayersInput, { layers: ["Base"], output_dir: "/tmp/parts" }],
    [validateExportCompositeInput, { layers: ["Base"], output_path: "/tmp/look.png" }],
  ];
  for (const [validate, fields] of validators) {
    for (const frameIndex of [-1, 1.5, "1", null]) {
      assert.throws(
        () => validate({ input_path: testSpritePath, ...fields, frame_index: frameIndex }),
        /frame_index must be a non-negative integer/,
      );
    }
  }
});

test("validates create_frame input", () => {
  assert.deepEqual(validateCreateFrameInput({ input_path: testSpritePath }), { inputPath: testSpritePath, sourceFrame: undefined });
  assert.deepEqual(validateCreateFrameInput({ input_path: testSpritePath, source_frame: 0 }), { inputPath: testSpritePath, sourceFrame: 0 });
  for (const sourceFrame of [-1, 0.5, "0"]) {
    assert.throws(
      () => validateCreateFrameInput({ input_path: testSpritePath, source_frame: sourceFrame }),
      /source_frame must be a non-negative integer/,
    );
  }
  assert.throws(() => validateCreateFrameInput({ input_path: "sprite.aseprite" }), /input_path must be an absolute path/);
  assert.throws(() => validateCreateFrameInput({ input_path: "/tmp/sprite.png" }), /input_path must end with .aseprite/);
  assert.throws(() => validateCreateFrameInput({ input_path: testSpritePath, frame_index: 1 }));
});

test("validates set_frame_duration input", () => {
  assert.deepEqual(
    validateSetFrameDurationInput({ input_path: testSpritePath, frame_index: 2, duration_ms: 250 }),
    { inputPath: testSpritePath, frameIndex: 2, durationMs: 250 },
  );
  assert.deepEqual(
    validateSetFrameDurationInput({ input_path: testSpritePath, frame_index: 0, duration_ms: 65535 }),
    { inputPath: testSpritePath, frameIndex: 0, durationMs: 65535 },
  );
  for (const durationMs of [0, -1, 1.5, "100", 65536, undefined]) {
    assert.throws(
      () => validateSetFrameDurationInput({ input_path: testSpritePath, frame_index: 0, duration_ms: durationMs }),
      /duration_ms must be an integer between 1 and 65535/,
    );
  }
  for (const frameIndex of [-1, 0.5, "0", undefined]) {
    assert.throws(
      () => validateSetFrameDurationInput({ input_path: testSpritePath, frame_index: frameIndex, duration_ms: 100 }),
      /frame_index must be a non-negative integer/,
    );
  }
  assert.throws(() => validateSetFrameDurationInput({ input_path: "sprite.aseprite", frame_index: 0, duration_ms: 100 }), /input_path must be an absolute path/);
  assert.throws(() => validateSetFrameDurationInput({ input_path: "/tmp/sprite.png", frame_index: 0, duration_ms: 100 }), /input_path must end with .aseprite/);
  assert.throws(() => validateSetFrameDurationInput({ input_path: testSpritePath, frame_index: 0, duration_ms: 100, extra: true }));
});

test("validates create_tag input", () => {
  assert.deepEqual(
    validateCreateTagInput({ input_path: testSpritePath, name: "walk", from_frame: 4, to_frame: 11 }),
    { inputPath: testSpritePath, name: "walk", fromFrame: 4, toFrame: 11, direction: "forward" },
  );
  for (const direction of ["forward", "reverse", "pingpong", "pingpong_reverse"]) {
    assert.equal(validateCreateTagInput({ input_path: testSpritePath, name: "idle", from_frame: 0, to_frame: 0, direction }).direction, direction);
  }
  for (const direction of ["ping-pong", "FORWARD", "", 1]) {
    assert.throws(
      () => validateCreateTagInput({ input_path: testSpritePath, name: "idle", from_frame: 0, to_frame: 1, direction }),
      /direction must be one of forward, reverse, pingpong, pingpong_reverse/,
    );
  }
  for (const name of ["", "bad\nname", "x".repeat(129), 7, undefined]) {
    assert.throws(
      () => validateCreateTagInput({ input_path: testSpritePath, name, from_frame: 0, to_frame: 1 }),
      /name must be a non-empty printable string up to 128 characters/,
    );
  }
  for (const field of ["from_frame", "to_frame"]) {
    for (const value of [-1, 0.5, "0", undefined]) {
      assert.throws(
        () => validateCreateTagInput({ input_path: testSpritePath, name: "idle", from_frame: 0, to_frame: 1, [field]: value }),
        new RegExp(`${field} must be a non-negative integer`),
      );
    }
  }
  assert.throws(
    () => validateCreateTagInput({ input_path: testSpritePath, name: "idle", from_frame: 3, to_frame: 2 }),
    /from_frame must be less than or equal to to_frame/,
  );
  assert.throws(() => validateCreateTagInput({ input_path: "sprite.aseprite", name: "idle", from_frame: 0, to_frame: 1 }), /input_path must be an absolute path/);
  assert.throws(() => validateCreateTagInput({ input_path: "/tmp/sprite.png", name: "idle", from_frame: 0, to_frame: 1 }), /input_path must end with .aseprite/);
  assert.throws(() => validateCreateTagInput({ input_path: testSpritePath, name: "idle", from_frame: 0, to_frame: 1, replace: true }));
});

test("inspect warnings can be disabled for the A/B evaluation", () => {
  const grid = ["A.A"];
  assert.equal(server.inspectWarnings(grid, {}).length, 1);
  assert.deepEqual(server.inspectWarnings(grid, { ASEPRITE_MCP_DISABLE_WARNINGS: "1" }), []);
});
