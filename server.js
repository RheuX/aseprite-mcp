import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import { existsSync } from "node:fs";
import { access, copyFile, link, lstat, mkdtemp, readFile, rm } from "node:fs/promises";
import { constants } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { promisify } from "node:util";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import * as z from "zod/v4";

import { compositeWarnings } from "./composite_audit.js";

const executeFile = promisify(execFile);
const projectDirectory = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ASEPRITE_PATHS = [
  "/Applications/Aseprite.app/Contents/MacOS/aseprite",
  resolve(homedir(), "Applications/Aseprite.app/Contents/MacOS/aseprite"),
];

export function resolveAsepriteExecutable(environment = process.env) {
  const configuredPath = environment.ASEPRITE_PATH?.trim();
  if (configuredPath) return configuredPath;

  return DEFAULT_ASEPRITE_PATHS.find((candidate) => existsSync(candidate))
    ?? DEFAULT_ASEPRITE_PATHS[0];
}

export const ASEPRITE_EXECUTABLE = resolveAsepriteExecutable();
const CREATE_SPRITE_SCRIPT = resolve(projectDirectory, "scripts/create_sprite.lua");
const DRAW_PIXELS_SCRIPT = resolve(projectDirectory, "scripts/draw_pixels.lua");
const DRAW_PRIMITIVES_SCRIPT = resolve(projectDirectory, "scripts/draw_primitives.lua");
const INSPECT_SPRITE_SCRIPT = resolve(projectDirectory, "scripts/inspect_sprite.lua");
const PREVIEW_SPRITE_SCRIPT = resolve(projectDirectory, "scripts/preview_sprite.lua");
const MANAGE_LAYERS_SCRIPT = resolve(projectDirectory, "scripts/manage_layers.lua");
const REPLACE_COLOR_SCRIPT = resolve(projectDirectory, "scripts/replace_color.lua");
const CREATE_FRAME_SCRIPT = resolve(projectDirectory, "scripts/create_frame.lua");
const SET_FRAME_DURATION_SCRIPT = resolve(projectDirectory, "scripts/set_frame_duration.lua");
const CREATE_TAG_SCRIPT = resolve(projectDirectory, "scripts/create_tag.lua");
const EXPORT_LAYER_SCRIPT = resolve(projectDirectory, "scripts/export_layer.lua");
const EXPORT_LAYERS_SCRIPT = resolve(projectDirectory, "scripts/export_layers.lua");
const MAX_DIMENSION = 16384;
const MAX_PIXELS = 4096;
const MAX_INSPECTED_PIXELS = 4096;
const DEFAULT_PREVIEW_SCALE = 4;
const MAX_PREVIEW_SCALE = 16;
const MAX_PREVIEW_PIXELS = 4 * 1024 * 1024;
// Inline images must stay within common client limits: 8000 px per side and 5 MB of base64 data.
const MAX_PREVIEW_DIMENSION = 8000;
const MAX_PREVIEW_BYTES = 3_750_000;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const MAX_EXPORT_LAYERS = 256;
// .aseprite stores frame durations as an unsigned 16-bit millisecond value.
const MAX_FRAME_DURATION_MS = 65535;
const TAG_DIRECTIONS = ["forward", "reverse", "pingpong", "pingpong_reverse"];
const HEX_COLOR = /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/;
const INSPECT_RESULT_PREFIX = "__ASEPRITE_MCP_INSPECT_JSON__";
const DRAW_RESULT_PREFIX = "__ASEPRITE_MCP_DRAW_RESULT__";
const REPLACE_COLOR_RESULT_PREFIX = "__ASEPRITE_MCP_REPLACE_COLOR_RESULT__";
const CREATE_FRAME_RESULT_PREFIX = "__ASEPRITE_MCP_CREATE_FRAME__";
const SET_FRAME_DURATION_RESULT_PREFIX = "__ASEPRITE_MCP_SET_FRAME_DURATION__";
const CREATE_TAG_RESULT_PREFIX = "__ASEPRITE_MCP_CREATE_TAG__";
const EXPORT_LAYER_RESULT_PREFIX = "__ASEPRITE_MCP_EXPORT_LAYER__";
const EXPORT_LAYERS_RESULT_PREFIX = "__ASEPRITE_MCP_EXPORT_LAYERS__";
const LAYER_PATH_RESULT_PREFIX = "__ASEPRITE_MCP_LAYER_PATH__";
const dimensionSchema = (name) => z.number({ error: `${name} must be an integer between 1 and ${MAX_DIMENSION}` })
  .int({ error: `${name} must be an integer between 1 and ${MAX_DIMENSION}` })
  .min(1, { error: `${name} must be an integer between 1 and ${MAX_DIMENSION}` })
  .max(MAX_DIMENSION, { error: `${name} must be an integer between 1 and ${MAX_DIMENSION}` });
const coordinateSchema = (name) => z.number({ error: `${name} must be an integer` })
  .int({ error: `${name} must be an integer` });
const colorSchema = z.string({ error: "color must be #RRGGBB or #RRGGBBAA" })
  .regex(HEX_COLOR, { error: "color must be #RRGGBB or #RRGGBBAA" });
const printableNameSchema = (name) => z.string({ error: `${name} must be a non-empty printable string up to 128 characters` })
  .min(1, { error: `${name} must be a non-empty printable string up to 128 characters` })
  .max(128, { error: `${name} must be a non-empty printable string up to 128 characters` })
  // eslint-disable-next-line no-control-regex -- rejecting control characters is the point.
  .regex(/^[^\u0000-\u001f\u007f-\u009f]+$/, { error: `${name} must be a non-empty printable string up to 128 characters` });
// "/" separates group paths in layer selectors, so names written to the sprite must not contain it.
const newLayerNameSchema = (name) => printableNameSchema(name)
  .regex(/^[^/]+$/, { error: `${name} must not contain "/" because it separates group paths` });
const LAYER_NAME_SCHEMA = printableNameSchema("layer_name");
const NEW_LAYER_NAME_SCHEMA = newLayerNameSchema("layer_name");
const OPTIONAL_LAYER_SCHEMA = LAYER_NAME_SCHEMA.optional();
const OPTIONAL_PARENT_GROUP_SCHEMA = printableNameSchema("parent_group").optional();
const requiredFrameIndexSchema = (name) => z.number({ error: `${name} must be a non-negative integer` })
  .int({ error: `${name} must be a non-negative integer` })
  .min(0, { error: `${name} must be a non-negative integer` });
const frameIndexSchema = (name) => requiredFrameIndexSchema(name).optional();
const OPTIONAL_FRAME_INDEX_SCHEMA = frameIndexSchema("frame_index");
const LAYER_LIST_ERROR = `layers must be a non-empty array of unique layer names with at most ${MAX_EXPORT_LAYERS} items`;
const LAYER_LIST_SCHEMA = z.array(printableNameSchema("each layers entry"), { error: LAYER_LIST_ERROR })
  .min(1, { error: LAYER_LIST_ERROR })
  .max(MAX_EXPORT_LAYERS, { error: LAYER_LIST_ERROR })
  .refine((layers) => new Set(layers).size === layers.length, { error: LAYER_LIST_ERROR });
const OVERWRITE_SCHEMA = z.boolean({ error: "overwrite must be a boolean" }).optional();
const TAG_DIRECTION_SCHEMA = z.enum(TAG_DIRECTIONS, { error: `direction must be one of ${TAG_DIRECTIONS.join(", ")}` });

export const CREATE_SPRITE_INPUT_SCHEMA = z.strictObject({
  width: dimensionSchema("width"),
  height: dimensionSchema("height"),
  output_path: z.string(),
});
export const DRAW_PIXELS_INPUT_SCHEMA = z.strictObject({
  input_path: z.string(),
  pixels: z.array(z.strictObject({
    x: coordinateSchema("x"),
    y: coordinateSchema("y"),
    color: colorSchema,
  })).min(1, { error: `pixels must be a non-empty array with at most ${MAX_PIXELS} items` })
    .max(MAX_PIXELS, { error: `pixels must be a non-empty array with at most ${MAX_PIXELS} items` }),
  layer_name: OPTIONAL_LAYER_SCHEMA,
  frame_index: OPTIONAL_FRAME_INDEX_SCHEMA,
});
export const INSPECT_SPRITE_INPUT_SCHEMA = z.strictObject({
  input_path: z.string(),
  frame_index: OPTIONAL_FRAME_INDEX_SCHEMA,
});
export const EXPORT_PNG_INPUT_SCHEMA = z.strictObject({
  input_path: z.string(),
  output_path: z.string(),
});
export const PREVIEW_SPRITE_INPUT_SCHEMA = INSPECT_SPRITE_INPUT_SCHEMA.extend({
  scale: z.number().int().min(1).max(MAX_PREVIEW_SCALE).optional(),
});
export const EXPORT_LAYER_INPUT_SCHEMA = z.strictObject({
  input_path: z.string(),
  layer_name: LAYER_NAME_SCHEMA,
  output_path: z.string(),
  frame_index: OPTIONAL_FRAME_INDEX_SCHEMA,
});
export const EXPORT_LAYERS_INPUT_SCHEMA = z.strictObject({
  input_path: z.string(),
  output_dir: z.string(),
  layers: LAYER_LIST_SCHEMA,
  frame_index: OPTIONAL_FRAME_INDEX_SCHEMA,
  overwrite: OVERWRITE_SCHEMA,
});
export const EXPORT_COMPOSITE_INPUT_SCHEMA = z.strictObject({
  input_path: z.string(),
  output_path: z.string(),
  layers: LAYER_LIST_SCHEMA,
  frame_index: OPTIONAL_FRAME_INDEX_SCHEMA,
  overwrite: OVERWRITE_SCHEMA,
});
export const DRAW_RECTANGLE_INPUT_SCHEMA = z.strictObject({
  input_path: z.string(),
  x: coordinateSchema("x"),
  y: coordinateSchema("y"),
  width: dimensionSchema("width"),
  height: dimensionSchema("height"),
  color: colorSchema,
  layer_name: OPTIONAL_LAYER_SCHEMA,
  frame_index: OPTIONAL_FRAME_INDEX_SCHEMA,
});
export const DRAW_LINE_INPUT_SCHEMA = z.strictObject({
  input_path: z.string(),
  x1: coordinateSchema("x1"),
  y1: coordinateSchema("y1"),
  x2: coordinateSchema("x2"),
  y2: coordinateSchema("y2"),
  color: colorSchema,
  layer_name: OPTIONAL_LAYER_SCHEMA,
  frame_index: OPTIONAL_FRAME_INDEX_SCHEMA,
});
export const ERASE_PIXELS_INPUT_SCHEMA = z.strictObject({
  input_path: z.string(),
  pixels: z.array(z.strictObject({ x: coordinateSchema("x"), y: coordinateSchema("y") }))
    .min(1, { error: `pixels must be a non-empty array with at most ${MAX_PIXELS} items` })
    .max(MAX_PIXELS, { error: `pixels must be a non-empty array with at most ${MAX_PIXELS} items` }),
  layer_name: OPTIONAL_LAYER_SCHEMA,
  frame_index: OPTIONAL_FRAME_INDEX_SCHEMA,
});
export const FILL_REGION_INPUT_SCHEMA = z.strictObject({
  input_path: z.string(),
  x: coordinateSchema("x"),
  y: coordinateSchema("y"),
  color: colorSchema,
  layer_name: OPTIONAL_LAYER_SCHEMA,
  frame_index: OPTIONAL_FRAME_INDEX_SCHEMA,
});
export const REPLACE_COLOR_INPUT_SCHEMA = z.strictObject({
  input_path: z.string(),
  from_color: colorSchema,
  to_color: colorSchema,
  layer_name: OPTIONAL_LAYER_SCHEMA,
});
export const CREATE_FRAME_INPUT_SCHEMA = z.strictObject({
  input_path: z.string(),
  source_frame: frameIndexSchema("source_frame"),
});
export const SET_FRAME_DURATION_INPUT_SCHEMA = z.strictObject({
  input_path: z.string(),
  frame_index: requiredFrameIndexSchema("frame_index"),
  duration_ms: z.number({ error: `duration_ms must be an integer between 1 and ${MAX_FRAME_DURATION_MS}` })
    .int({ error: `duration_ms must be an integer between 1 and ${MAX_FRAME_DURATION_MS}` })
    .min(1, { error: `duration_ms must be an integer between 1 and ${MAX_FRAME_DURATION_MS}` })
    .max(MAX_FRAME_DURATION_MS, { error: `duration_ms must be an integer between 1 and ${MAX_FRAME_DURATION_MS}` }),
});
export const CREATE_TAG_INPUT_SCHEMA = z.strictObject({
  input_path: z.string(),
  name: printableNameSchema("name"),
  from_frame: requiredFrameIndexSchema("from_frame"),
  to_frame: requiredFrameIndexSchema("to_frame"),
  direction: TAG_DIRECTION_SCHEMA.optional(),
});
export const CREATE_LAYER_INPUT_SCHEMA = z.strictObject({
  input_path: z.string(),
  layer_name: NEW_LAYER_NAME_SCHEMA,
  parent_group: OPTIONAL_PARENT_GROUP_SCHEMA,
});
export const CREATE_GROUP_INPUT_SCHEMA = z.strictObject({
  input_path: z.string(),
  group_name: newLayerNameSchema("group_name"),
  parent_group: OPTIONAL_PARENT_GROUP_SCHEMA,
});
export const MOVE_LAYER_INPUT_SCHEMA = z.strictObject({
  input_path: z.string(),
  layer_name: LAYER_NAME_SCHEMA,
  parent_group: OPTIONAL_PARENT_GROUP_SCHEMA,
});
export const RENAME_LAYER_INPUT_SCHEMA = z.strictObject({
  input_path: z.string(),
  layer_name: LAYER_NAME_SCHEMA,
  new_name: NEW_LAYER_NAME_SCHEMA,
});
export const DELETE_LAYER_INPUT_SCHEMA = z.strictObject({
  input_path: z.string(),
  layer_name: LAYER_NAME_SCHEMA,
});
export const SET_LAYER_VISIBILITY_INPUT_SCHEMA = z.strictObject({
  input_path: z.string(),
  layer_name: LAYER_NAME_SCHEMA,
  visible: z.boolean(),
});
const CREATE_SPRITE_SUCCESS_SCHEMA = z.strictObject({
  ok: z.literal(true),
  output_path: z.string(),
  bytes: z.number().int().positive(),
});
const DRAW_PIXELS_SUCCESS_SCHEMA = z.strictObject({
  ok: z.literal(true),
  input_path: z.string(),
  pixel_count: z.number().int().positive(),
  layer_name: z.string().nullable(),
});
const DRAW_PRIMITIVE_SUCCESS_SCHEMA = z.strictObject({
  ok: z.literal(true),
  input_path: z.string(),
  pixel_count: z.number().int().nonnegative(),
  layer_name: z.string().nullable(),
});
const REPLACE_COLOR_SUCCESS_SCHEMA = z.strictObject({
  ok: z.literal(true),
  input_path: z.string(),
  pixel_count: z.number().int().nonnegative(),
  layer_name: z.string().nullable(),
});
const INSPECT_SPRITE_SUCCESS_SCHEMA = z.strictObject({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  colorMode: z.string(),
  frameCount: z.number().int().positive(),
  inspectedFrame: z.number().int().nonnegative(),
  frames: z.array(z.strictObject({
    index: z.number().int().nonnegative(),
    durationMs: z.number().int().nonnegative(),
  })),
  tags: z.array(z.strictObject({
    name: z.string(),
    fromFrame: z.number().int().nonnegative(),
    toFrame: z.number().int().nonnegative(),
    direction: TAG_DIRECTION_SCHEMA,
  })),
  layers: z.array(z.strictObject({
    name: z.string(),
    path: z.string(),
    parent: z.string().nullable(),
    type: z.string(),
    visible: z.boolean(),
    hasCel: z.boolean(),
  })),
  pixels: z.array(z.strictObject({
    layer: z.string(),
    layerPath: z.string(),
    x: z.number().int(),
    y: z.number().int(),
    color: z.string().regex(HEX_COLOR),
  })),
  pixelLimit: z.number().int().positive(),
  pixelsTruncated: z.boolean(),
  pixelRepresentation: z.literal("layer-specific-frame"),
  composite_grid: z.array(z.string()).nullable(),
  composite_grid_legend: z.record(z.string(), z.string().regex(HEX_COLOR)),
  composite_grid_omitted: z.boolean(),
  composite_warnings: z.array(z.string()),
  colors: z.array(z.strictObject({
    color: z.string().regex(HEX_COLOR),
    pixel_count: z.number().int().positive(),
  })),
});
const CREATE_FRAME_SUCCESS_SCHEMA = z.strictObject({
  ok: z.literal(true),
  input_path: z.string(),
  frame_index: z.number().int().nonnegative(),
  frame_count: z.number().int().positive(),
});
const SET_FRAME_DURATION_SUCCESS_SCHEMA = z.strictObject({
  ok: z.literal(true),
  input_path: z.string(),
  frame_index: z.number().int().nonnegative(),
  duration_ms: z.number().int().positive(),
});
const CREATE_TAG_SUCCESS_SCHEMA = z.strictObject({
  ok: z.literal(true),
  input_path: z.string(),
  name: z.string(),
  from_frame: z.number().int().nonnegative(),
  to_frame: z.number().int().nonnegative(),
  direction: TAG_DIRECTION_SCHEMA,
});
const CREATE_LAYER_SUCCESS_SCHEMA = z.strictObject({
  ok: z.literal(true),
  input_path: z.string(),
  layer_name: z.string(),
  parent_group: z.string().nullable(),
  layer_path: z.string(),
});
const CREATE_GROUP_SUCCESS_SCHEMA = z.strictObject({
  ok: z.literal(true),
  input_path: z.string(),
  group_name: z.string(),
  parent_group: z.string().nullable(),
  group_path: z.string(),
});
const MOVE_LAYER_SUCCESS_SCHEMA = z.strictObject({
  ok: z.literal(true),
  input_path: z.string(),
  layer_name: z.string(),
  parent_group: z.string().nullable(),
  layer_path: z.string(),
});
const RENAME_LAYER_SUCCESS_SCHEMA = z.strictObject({
  ok: z.literal(true),
  input_path: z.string(),
  layer_name: z.string(),
  new_name: z.string(),
});
const DELETE_LAYER_SUCCESS_SCHEMA = z.strictObject({
  ok: z.literal(true),
  input_path: z.string(),
  layer_name: z.string(),
});
const SET_LAYER_VISIBILITY_SUCCESS_SCHEMA = z.strictObject({
  ok: z.literal(true),
  input_path: z.string(),
  layer_name: z.string(),
  visible: z.boolean(),
});
const EXPORT_PNG_SUCCESS_SCHEMA = z.strictObject({
  ok: z.literal(true),
  input_path: z.string(),
  output_path: z.string(),
  bytes: z.number().int().positive(),
});
const PREVIEW_SPRITE_SUCCESS_SCHEMA = z.strictObject({
  ok: z.literal(true),
  input_path: z.string(),
  frame_index: z.number().int().nonnegative(),
  scale: z.number().int().positive(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
const EXPORT_SPRITESHEET_SUCCESS_SCHEMA = EXPORT_PNG_SUCCESS_SCHEMA.extend({
  data_path: z.string(),
  frame_count: z.number().int().positive(),
});
const EXPORT_LAYER_SUCCESS_SCHEMA = z.strictObject({
  ok: z.literal(true),
  input_path: z.string(),
  layer_name: z.string(),
  layer_path: z.string(),
  frame_index: z.number().int().nonnegative(),
  output_path: z.string(),
  bytes: z.number().int().positive(),
});
const EXPORT_LAYERS_SUCCESS_SCHEMA = z.strictObject({
  ok: z.literal(true),
  input_path: z.string(),
  output_dir: z.string(),
  frame_index: z.number().int().nonnegative(),
  exports: z.array(z.strictObject({
    layer_name: z.string(),
    layer_path: z.string(),
    output_path: z.string(),
    bytes: z.number().int().positive(),
  })),
});
const EXPORT_COMPOSITE_SUCCESS_SCHEMA = z.strictObject({
  ok: z.literal(true),
  input_path: z.string(),
  layers: z.array(z.string()),
  layer_paths: z.array(z.string()),
  frame_index: z.number().int().nonnegative(),
  output_path: z.string(),
  bytes: z.number().int().positive(),
});

function parseToolInput(schema, input) {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new Error(result.error.issues.map((issue) => issue.message).join("; "));
  }
  return result.data;
}

export function validateCreateSpriteInput(input) {
  const { width, height, output_path: outputPath } = parseToolInput(CREATE_SPRITE_INPUT_SCHEMA, input);
  if (!isAbsolute(outputPath)) {
    throw new Error("output_path must be an absolute path");
  }

  const resolvedOutputPath = resolve(outputPath);
  if (extname(resolvedOutputPath).toLowerCase() !== ".aseprite") {
    throw new Error("output_path must end with .aseprite");
  }

  return { width, height, outputPath: resolvedOutputPath };
}

export function validateDrawPixelsInput(input) {
  const { input_path: inputPath, pixels, layer_name: layerName, frame_index: frameIndex = 0 } = parseToolInput(DRAW_PIXELS_INPUT_SCHEMA, input);
  if (!isAbsolute(inputPath)) {
    throw new Error("input_path must be an absolute path");
  }
  const resolvedInputPath = resolve(inputPath);
  if (extname(resolvedInputPath).toLowerCase() !== ".aseprite") {
    throw new Error("input_path must end with .aseprite");
  }
  return { inputPath: resolvedInputPath, pixels, layerName, frameIndex };
}

function validatePrimitiveInput(schema, input) {
  const { input_path: inputPath, layer_name: layerName, frame_index: frameIndex = 0, ...operation } = parseToolInput(schema, input);
  if (!isAbsolute(inputPath)) throw new Error("input_path must be an absolute path");
  const resolvedInputPath = resolve(inputPath);
  if (extname(resolvedInputPath).toLowerCase() !== ".aseprite") {
    throw new Error("input_path must end with .aseprite");
  }
  return { inputPath: resolvedInputPath, ...operation, layerName, frameIndex };
}

export function validateDrawRectangleInput(input) {
  const result = validatePrimitiveInput(DRAW_RECTANGLE_INPUT_SCHEMA, input);
  if (result.width * result.height > MAX_PIXELS) {
    throw new Error(`rectangle must cover at most ${MAX_PIXELS} pixels`);
  }
  return result;
}

export function validateDrawLineInput(input) {
  const result = validatePrimitiveInput(DRAW_LINE_INPUT_SCHEMA, input);
  if (Math.max(Math.abs(result.x2 - result.x1), Math.abs(result.y2 - result.y1)) + 1 > MAX_PIXELS) {
    throw new Error(`line must cover at most ${MAX_PIXELS} pixels`);
  }
  return result;
}

export function validateErasePixelsInput(input) {
  return validatePrimitiveInput(ERASE_PIXELS_INPUT_SCHEMA, input);
}

export function validateFillRegionInput(input) {
  return validatePrimitiveInput(FILL_REGION_INPUT_SCHEMA, input);
}

export function validateReplaceColorInput(input) {
  const { input_path: inputPath, from_color: fromColor, to_color: toColor, layer_name: layerName } = parseToolInput(REPLACE_COLOR_INPUT_SCHEMA, input);
  if (!isAbsolute(inputPath)) throw new Error("input_path must be an absolute path");
  const resolvedInputPath = resolve(inputPath);
  if (extname(resolvedInputPath).toLowerCase() !== ".aseprite") {
    throw new Error("input_path must end with .aseprite");
  }
  return { inputPath: resolvedInputPath, fromColor, toColor, layerName };
}

export function validateInspectSpriteInput(input) {
  const { input_path: inputPath, frame_index: frameIndex = 0 } = parseToolInput(INSPECT_SPRITE_INPUT_SCHEMA, input);
  if (!isAbsolute(inputPath)) {
    throw new Error("input_path must be an absolute path");
  }
  const resolvedInputPath = resolve(inputPath);
  if (extname(resolvedInputPath).toLowerCase() !== ".aseprite") {
    throw new Error("input_path must end with .aseprite");
  }
  return { inputPath: resolvedInputPath, frameIndex };
}

export function validateCreateFrameInput(input) {
  const { input_path: inputPath, source_frame: sourceFrame } = parseToolInput(CREATE_FRAME_INPUT_SCHEMA, input);
  if (!isAbsolute(inputPath)) throw new Error("input_path must be an absolute path");
  const resolvedInputPath = resolve(inputPath);
  if (extname(resolvedInputPath).toLowerCase() !== ".aseprite") {
    throw new Error("input_path must end with .aseprite");
  }
  return { inputPath: resolvedInputPath, sourceFrame };
}

export function validateSetFrameDurationInput(input) {
  const { input_path: inputPath, frame_index: frameIndex, duration_ms: durationMs } = parseToolInput(SET_FRAME_DURATION_INPUT_SCHEMA, input);
  if (!isAbsolute(inputPath)) throw new Error("input_path must be an absolute path");
  const resolvedInputPath = resolve(inputPath);
  if (extname(resolvedInputPath).toLowerCase() !== ".aseprite") {
    throw new Error("input_path must end with .aseprite");
  }
  return { inputPath: resolvedInputPath, frameIndex, durationMs };
}

export function validateCreateTagInput(input) {
  const { input_path: inputPath, name, from_frame: fromFrame, to_frame: toFrame, direction = "forward" } = parseToolInput(CREATE_TAG_INPUT_SCHEMA, input);
  if (!isAbsolute(inputPath)) throw new Error("input_path must be an absolute path");
  const resolvedInputPath = resolve(inputPath);
  if (extname(resolvedInputPath).toLowerCase() !== ".aseprite") {
    throw new Error("input_path must end with .aseprite");
  }
  if (fromFrame > toFrame) throw new Error("from_frame must be less than or equal to to_frame");
  return { inputPath: resolvedInputPath, name, fromFrame, toFrame, direction };
}

export function validateExportPngInput(input) {
  const { input_path: inputPath, output_path: outputPath } = parseToolInput(EXPORT_PNG_INPUT_SCHEMA, input);
  if (!isAbsolute(inputPath)) throw new Error("input_path must be an absolute path");
  if (!isAbsolute(outputPath)) throw new Error("output_path must be an absolute path");
  const resolvedInputPath = resolve(inputPath);
  const resolvedOutputPath = resolve(outputPath);
  if (extname(resolvedInputPath).toLowerCase() !== ".aseprite") {
    throw new Error("input_path must end with .aseprite");
  }
  if (extname(resolvedOutputPath).toLowerCase() !== ".png") {
    throw new Error("output_path must end with .png");
  }
  return { inputPath: resolvedInputPath, outputPath: resolvedOutputPath };
}

export function validateExportLayerInput(input) {
  const { layer_name: layerName, frame_index: frameIndex = 0, ...paths } = parseToolInput(EXPORT_LAYER_INPUT_SCHEMA, input);
  return { ...validateExportPngInput(paths), layerName, frameIndex };
}

// Each part is written as <selector>.png with "/" and "\" replaced by "__", so "hair_back/hair_01"
// becomes hair_back__hair_01.png and no name acts as a path separator on Windows. Names are
// compared case-insensitively because macOS and Windows file systems usually are.
export function validateExportLayersInput(input) {
  const { output_dir: outputDir, layers, frame_index: frameIndex = 0, overwrite = false, input_path } = parseToolInput(EXPORT_LAYERS_INPUT_SCHEMA, input);
  if (!isAbsolute(outputDir)) throw new Error("output_dir must be an absolute path");
  const resolvedOutputDir = resolve(outputDir);
  const exports = layers.map((layerName) => ({ layerName, outputPath: resolve(resolvedOutputDir, `${layerName.replaceAll(/[/\\]/g, "__")}.png`) }));
  for (const { layerName, outputPath } of exports) {
    // Catches anything the replacement cannot, such as a Windows drive prefix like "C:part".
    if (dirname(outputPath) !== resolvedOutputDir) throw new Error(`layer ${layerName} would export outside output_dir`);
  }
  const seen = new Map();
  for (const { layerName, outputPath } of exports) {
    const key = outputPath.toLowerCase();
    if (seen.has(key)) throw new Error(`layers ${seen.get(key)} and ${layerName} would both export to ${outputPath}`);
    seen.set(key, layerName);
  }
  const { inputPath } = validateExportPngInput({ input_path, output_path: exports[0].outputPath });
  return { inputPath, outputDir: resolvedOutputDir, exports, frameIndex, overwrite };
}

export function validateExportCompositeInput(input) {
  const { layers, frame_index: frameIndex = 0, overwrite = false, ...paths } = parseToolInput(EXPORT_COMPOSITE_INPUT_SCHEMA, input);
  return { ...validateExportPngInput(paths), layers, frameIndex, overwrite };
}

function validateLayerOperationInput(schema, input) {
  const parsed = parseToolInput(schema, input);
  const { input_path: inputPath, layer_name: layerName, new_name: newName, visible, parent_group: parentGroup } = parsed;
  if (!isAbsolute(inputPath)) {
    throw new Error("input_path must be an absolute path");
  }
  const resolvedInputPath = resolve(inputPath);
  if (extname(resolvedInputPath).toLowerCase() !== ".aseprite") {
    throw new Error("input_path must end with .aseprite");
  }
  return {
    inputPath: resolvedInputPath,
    layerName,
    ...(newName === undefined ? {} : { newName }),
    ...(visible === undefined ? {} : { visible }),
    ...(parentGroup === undefined ? {} : { parentGroup }),
  };
}

export function validateCreateLayerInput(input) {
  return validateLayerOperationInput(CREATE_LAYER_INPUT_SCHEMA, input);
}

export function validateCreateGroupInput(input) {
  const { group_name: groupName, ...rest } = parseToolInput(CREATE_GROUP_INPUT_SCHEMA, input);
  const { layerName, ...validated } = validateLayerOperationInput(CREATE_LAYER_INPUT_SCHEMA, { ...rest, layer_name: groupName });
  return { ...validated, groupName: layerName };
}

export function validateMoveLayerInput(input) {
  return validateLayerOperationInput(MOVE_LAYER_INPUT_SCHEMA, input);
}

export function validateRenameLayerInput(input) {
  return validateLayerOperationInput(RENAME_LAYER_INPUT_SCHEMA, input);
}

export function validateDeleteLayerInput(input) {
  return validateLayerOperationInput(DELETE_LAYER_INPUT_SCHEMA, input);
}

export function validateSetLayerVisibilityInput(input) {
  return validateLayerOperationInput(SET_LAYER_VISIBILITY_INPUT_SCHEMA, input);
}

function commandFailure(error) {
  const stdout = error.stdout?.trim() || "(no stdout)";
  const stderr = error.stderr?.trim() || "(no stderr)";
  return `Aseprite failed (exit ${error.code ?? "unknown"}).\nstdout:\n${stdout}\nstderr:\n${stderr}`;
}

function toolError(error) {
  const structuredContent = {
    ok: false,
    error: {
      message: error instanceof Error ? error.message : String(error),
    },
  };
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify(structuredContent) }],
  };
}

async function assertExistingRegularSprite(inputPath, requiredAccess, accessDescription) {
  let info;
  try {
    info = await lstat(inputPath);
  } catch {
    throw new Error(`input_path does not exist: ${inputPath}`);
  }
  if (!info.isFile() || info.isSymbolicLink()) {
    throw new Error("input_path must be a regular, non-symbolic-link file");
  }
  await access(inputPath, requiredAccess).catch(() => {
    throw new Error(`input_path is not ${accessDescription}: ${inputPath}`);
  });
}

async function assertExistingWritableSprite(inputPath) {
  await assertExistingRegularSprite(inputPath, constants.R_OK | constants.W_OK, "readable and writable");
}

async function assertExistingReadableSprite(inputPath) {
  await assertExistingRegularSprite(inputPath, constants.R_OK, "readable");
}

async function verifyAsepriteReadable(inputPath) {
  try {
    await executeFile(ASEPRITE_EXECUTABLE, ["--batch", "--list-layers", inputPath], {
      cwd: projectDirectory,
      maxBuffer: 1024 * 1024,
      timeout: 30_000,
    });
  } catch (error) {
    throw new Error(`Aseprite could not reopen the saved sprite.\n${commandFailure(error)}`);
  }
}

export async function createSprite(input) {
  const { width, height, outputPath } = validateCreateSpriteInput(input);
  const outputDirectory = dirname(outputPath);

  await access(ASEPRITE_EXECUTABLE, constants.X_OK).catch(() => {
    throw new Error(`Aseprite executable is unavailable: ${ASEPRITE_EXECUTABLE}`);
  });
  await access(CREATE_SPRITE_SCRIPT, constants.R_OK).catch(() => {
    throw new Error(`Bundled Lua script is unavailable: ${CREATE_SPRITE_SCRIPT}`);
  });
  await access(outputDirectory, constants.W_OK).catch(() => {
    throw new Error(`Output directory is not writable: ${outputDirectory}`);
  });

  try {
    const existing = await lstat(outputPath);
    if (existing.isSymbolicLink()) {
      throw new Error("output_path must not be a symbolic link");
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  const args = [
    "--batch",
    "--script-param", `width=${width}`,
    "--script-param", `height=${height}`,
    "--script-param", `output_path=${outputPath}`,
    "--script", CREATE_SPRITE_SCRIPT,
  ];

  let result;
  try {
    result = await executeFile(ASEPRITE_EXECUTABLE, args, {
      cwd: projectDirectory,
      maxBuffer: 1024 * 1024,
      timeout: 30_000,
    });
  } catch (error) {
    throw new Error(commandFailure(error));
  }

  let outputInfo;
  try {
    outputInfo = await lstat(outputPath);
  } catch {
    throw new Error(`Aseprite exited successfully but did not create: ${outputPath}`);
  }
  if (!outputInfo.isFile() || outputInfo.size === 0) {
    throw new Error(`Aseprite output is not a non-empty regular file: ${outputPath}`);
  }

  return {
    outputPath,
    bytes: outputInfo.size,
    stdout: result.stdout.trim(),
    stderr: result.stderr.trim(),
  };
}

export async function drawPixels(input) {
  const { inputPath, pixels, layerName, frameIndex } = validateDrawPixelsInput(input);
  await access(ASEPRITE_EXECUTABLE, constants.X_OK).catch(() => {
    throw new Error(`Aseprite executable is unavailable: ${ASEPRITE_EXECUTABLE}`);
  });
  await access(DRAW_PIXELS_SCRIPT, constants.R_OK).catch(() => {
    throw new Error(`Bundled Lua script is unavailable: ${DRAW_PIXELS_SCRIPT}`);
  });
  await assertExistingWritableSprite(inputPath);

  const args = [
    "--batch",
    "--script-param", `input_path=${inputPath}`,
    "--script-param", `pixels_json=${JSON.stringify(pixels)}`,
    "--script-param", `layer_name=${layerName ?? ""}`,
    "--script-param", `frame_index=${frameIndex}`,
    "--script", DRAW_PIXELS_SCRIPT,
  ];
  try {
    await executeFile(ASEPRITE_EXECUTABLE, args, {
      cwd: projectDirectory,
      maxBuffer: 1024 * 1024,
      timeout: 30_000,
    });
  } catch (error) {
    throw new Error(commandFailure(error));
  }
  await assertExistingWritableSprite(inputPath);
  await verifyAsepriteReadable(inputPath);
  return { inputPath, pixelCount: pixels.length, layerName: layerName ?? null };
}

function parseDrawResult(stdout) {
  const line = stdout.split(/\r?\n/).find((candidate) => candidate.startsWith(DRAW_RESULT_PREFIX));
  const pixelCount = Number(line?.slice(DRAW_RESULT_PREFIX.length));
  if (!Number.isSafeInteger(pixelCount) || pixelCount < 0) {
    throw new Error(`Aseprite drawing did not return a valid pixel count.\nstdout:\n${stdout.trim() || "(no stdout)"}`);
  }
  return pixelCount;
}

async function drawPrimitive(input, operation, validateInput) {
  const { inputPath, layerName, frameIndex, ...params } = validateInput(input);
  await access(ASEPRITE_EXECUTABLE, constants.X_OK).catch(() => {
    throw new Error(`Aseprite executable is unavailable: ${ASEPRITE_EXECUTABLE}`);
  });
  await access(DRAW_PRIMITIVES_SCRIPT, constants.R_OK).catch(() => {
    throw new Error(`Bundled Lua script is unavailable: ${DRAW_PRIMITIVES_SCRIPT}`);
  });
  await assertExistingWritableSprite(inputPath);
  const args = [
    "--batch",
    "--script-param", `input_path=${inputPath}`,
    "--script-param", `operation=${operation}`,
    "--script-param", `params_json=${JSON.stringify(params)}`,
    "--script-param", `layer_name=${layerName ?? ""}`,
    "--script-param", `frame_index=${frameIndex}`,
    "--script", DRAW_PRIMITIVES_SCRIPT,
  ];
  let result;
  try {
    result = await executeFile(ASEPRITE_EXECUTABLE, args, {
      cwd: projectDirectory,
      maxBuffer: 1024 * 1024,
      timeout: 30_000,
    });
  } catch (error) {
    throw new Error(commandFailure(error));
  }
  await assertExistingWritableSprite(inputPath);
  await verifyAsepriteReadable(inputPath);
  return { inputPath, pixelCount: parseDrawResult(result.stdout), layerName: layerName ?? null };
}

export async function drawRectangle(input) {
  return drawPrimitive(input, "rectangle", validateDrawRectangleInput);
}

export async function drawLine(input) {
  return drawPrimitive(input, "line", validateDrawLineInput);
}

export async function erasePixels(input) {
  return drawPrimitive(input, "erase", validateErasePixelsInput);
}

export async function fillRegion(input) {
  return drawPrimitive(input, "fill", validateFillRegionInput);
}

export async function replaceColor(input) {
  const { inputPath, fromColor, toColor, layerName } = validateReplaceColorInput(input);
  await access(ASEPRITE_EXECUTABLE, constants.X_OK).catch(() => {
    throw new Error(`Aseprite executable is unavailable: ${ASEPRITE_EXECUTABLE}`);
  });
  await access(REPLACE_COLOR_SCRIPT, constants.R_OK).catch(() => {
    throw new Error(`Bundled Lua script is unavailable: ${REPLACE_COLOR_SCRIPT}`);
  });
  await assertExistingWritableSprite(inputPath);
  let result;
  try {
    result = await executeFile(ASEPRITE_EXECUTABLE, [
      "--batch",
      "--script-param", `input_path=${inputPath}`,
      "--script-param", `from_color=${fromColor}`,
      "--script-param", `to_color=${toColor}`,
      "--script-param", `layer_name=${layerName ?? ""}`,
      "--script", REPLACE_COLOR_SCRIPT,
    ], {
      cwd: projectDirectory,
      maxBuffer: 1024 * 1024,
      timeout: 30_000,
    });
  } catch (error) {
    throw new Error(commandFailure(error));
  }
  await assertExistingWritableSprite(inputPath);
  await verifyAsepriteReadable(inputPath);
  const line = result.stdout.split(/\r?\n/).find((candidate) => candidate.startsWith(REPLACE_COLOR_RESULT_PREFIX));
  const pixelCount = Number(line?.slice(REPLACE_COLOR_RESULT_PREFIX.length));
  if (!Number.isSafeInteger(pixelCount) || pixelCount < 0) {
    throw new Error(`Aseprite color replacement did not return a valid pixel count.\nstdout:\n${result.stdout.trim() || "(no stdout)"}`);
  }
  return { inputPath, pixelCount, layerName: layerName ?? null };
}

export async function createFrame(input) {
  const { inputPath, sourceFrame } = validateCreateFrameInput(input);
  await access(ASEPRITE_EXECUTABLE, constants.X_OK).catch(() => {
    throw new Error(`Aseprite executable is unavailable: ${ASEPRITE_EXECUTABLE}`);
  });
  await access(CREATE_FRAME_SCRIPT, constants.R_OK).catch(() => {
    throw new Error(`Bundled Lua script is unavailable: ${CREATE_FRAME_SCRIPT}`);
  });
  await assertExistingWritableSprite(inputPath);
  let result;
  try {
    result = await executeFile(ASEPRITE_EXECUTABLE, [
      "--batch",
      "--script-param", `input_path=${inputPath}`,
      "--script-param", `source_frame=${sourceFrame ?? ""}`,
      "--script", CREATE_FRAME_SCRIPT,
    ], {
      cwd: projectDirectory,
      maxBuffer: 1024 * 1024,
      timeout: 30_000,
    });
  } catch (error) {
    throw new Error(commandFailure(error));
  }
  await assertExistingWritableSprite(inputPath);
  await verifyAsepriteReadable(inputPath);
  const line = result.stdout.split(/\r?\n/).find((candidate) => candidate.startsWith(CREATE_FRAME_RESULT_PREFIX));
  const [frameIndex, frameCount] = (line?.slice(CREATE_FRAME_RESULT_PREFIX.length) ?? "").split(",").map(Number);
  if (!Number.isSafeInteger(frameIndex) || !Number.isSafeInteger(frameCount) || frameIndex < 1 || frameCount !== frameIndex + 1) {
    throw new Error(`Aseprite frame creation did not return a valid frame index.\nstdout:\n${result.stdout.trim() || "(no stdout)"}`);
  }
  return { inputPath, frameIndex, frameCount };
}

export async function setFrameDuration(input) {
  const { inputPath, frameIndex, durationMs } = validateSetFrameDurationInput(input);
  await access(ASEPRITE_EXECUTABLE, constants.X_OK).catch(() => {
    throw new Error(`Aseprite executable is unavailable: ${ASEPRITE_EXECUTABLE}`);
  });
  await access(SET_FRAME_DURATION_SCRIPT, constants.R_OK).catch(() => {
    throw new Error(`Bundled Lua script is unavailable: ${SET_FRAME_DURATION_SCRIPT}`);
  });
  await assertExistingWritableSprite(inputPath);
  let result;
  try {
    result = await executeFile(ASEPRITE_EXECUTABLE, [
      "--batch",
      "--script-param", `input_path=${inputPath}`,
      "--script-param", `frame_index=${frameIndex}`,
      "--script-param", `duration_ms=${durationMs}`,
      "--script", SET_FRAME_DURATION_SCRIPT,
    ], {
      cwd: projectDirectory,
      maxBuffer: 1024 * 1024,
      timeout: 30_000,
    });
  } catch (error) {
    throw new Error(commandFailure(error));
  }
  await assertExistingWritableSprite(inputPath);
  await verifyAsepriteReadable(inputPath);
  const line = result.stdout.split(/\r?\n/).find((candidate) => candidate.startsWith(SET_FRAME_DURATION_RESULT_PREFIX));
  const [savedFrameIndex, savedDurationMs] = (line?.slice(SET_FRAME_DURATION_RESULT_PREFIX.length) ?? "").split(",").map(Number);
  if (savedFrameIndex !== frameIndex || savedDurationMs !== durationMs) {
    throw new Error(`Aseprite frame duration update did not return the requested duration.\nstdout:\n${result.stdout.trim() || "(no stdout)"}`);
  }
  return { inputPath, frameIndex, durationMs };
}

export async function createTag(input) {
  const { inputPath, name, fromFrame, toFrame, direction } = validateCreateTagInput(input);
  await access(ASEPRITE_EXECUTABLE, constants.X_OK).catch(() => {
    throw new Error(`Aseprite executable is unavailable: ${ASEPRITE_EXECUTABLE}`);
  });
  await access(CREATE_TAG_SCRIPT, constants.R_OK).catch(() => {
    throw new Error(`Bundled Lua script is unavailable: ${CREATE_TAG_SCRIPT}`);
  });
  await assertExistingWritableSprite(inputPath);
  let result;
  try {
    result = await executeFile(ASEPRITE_EXECUTABLE, [
      "--batch",
      "--script-param", `input_path=${inputPath}`,
      "--script-param", `name=${name}`,
      "--script-param", `from_frame=${fromFrame}`,
      "--script-param", `to_frame=${toFrame}`,
      "--script-param", `direction=${direction}`,
      "--script", CREATE_TAG_SCRIPT,
    ], {
      cwd: projectDirectory,
      maxBuffer: 1024 * 1024,
      timeout: 30_000,
    });
  } catch (error) {
    throw new Error(commandFailure(error));
  }
  await assertExistingWritableSprite(inputPath);
  await verifyAsepriteReadable(inputPath);
  const line = result.stdout.split(/\r?\n/).find((candidate) => candidate.startsWith(CREATE_TAG_RESULT_PREFIX));
  const [savedFromFrame, savedToFrame] = (line?.slice(CREATE_TAG_RESULT_PREFIX.length) ?? "").split(",").map(Number);
  if (savedFromFrame !== fromFrame || savedToFrame !== toFrame) {
    throw new Error(`Aseprite tag creation did not return the requested frame range.\nstdout:\n${result.stdout.trim() || "(no stdout)"}`);
  }
  return { inputPath, name, fromFrame, toFrame, direction };
}

async function manageLayer(input, operation, validateInput) {
  const { inputPath, layerName, newName, visible, parentGroup } = validateInput(input);
  await access(ASEPRITE_EXECUTABLE, constants.X_OK).catch(() => {
    throw new Error(`Aseprite executable is unavailable: ${ASEPRITE_EXECUTABLE}`);
  });
  await access(MANAGE_LAYERS_SCRIPT, constants.R_OK).catch(() => {
    throw new Error(`Bundled Lua script is unavailable: ${MANAGE_LAYERS_SCRIPT}`);
  });
  await assertExistingWritableSprite(inputPath);

  const args = [
    "--batch",
    "--script-param", `input_path=${inputPath}`,
    "--script-param", `operation=${operation}`,
    "--script-param", `layer_name=${layerName}`,
    "--script-param", `new_name=${newName ?? ""}`,
    "--script-param", `visible=${visible === undefined ? "" : String(visible)}`,
    "--script-param", `parent_group=${parentGroup ?? ""}`,
    "--script", MANAGE_LAYERS_SCRIPT,
  ];
  let result;
  try {
    result = await executeFile(ASEPRITE_EXECUTABLE, args, {
      cwd: projectDirectory,
      maxBuffer: 1024 * 1024,
      timeout: 30_000,
    });
  } catch (error) {
    throw new Error(commandFailure(error));
  }
  await assertExistingWritableSprite(inputPath);
  await verifyAsepriteReadable(inputPath);
  return { inputPath, layerName, ...(newName === undefined ? {} : { newName }), ...(visible === undefined ? {} : { visible }), stdout: result.stdout };
}

function parseLayerPath(stdout) {
  const line = stdout.split(/\r?\n/).find((candidate) => candidate.startsWith(LAYER_PATH_RESULT_PREFIX));
  if (!line) {
    throw new Error(`Aseprite layer creation did not return the created layer path.\nstdout:\n${stdout.trim() || "(no stdout)"}`);
  }
  return line.slice(LAYER_PATH_RESULT_PREFIX.length);
}

export async function createLayer(input) {
  const { stdout, ...result } = await manageLayer(input, "create", validateCreateLayerInput);
  return { ...result, parentGroup: input.parent_group ?? null, layerPath: parseLayerPath(stdout) };
}

export async function createGroup(input) {
  const validateInput = (raw) => {
    const { groupName, ...validated } = validateCreateGroupInput(raw);
    return { ...validated, layerName: groupName };
  };
  const { stdout, layerName, ...result } = await manageLayer(input, "create_group", validateInput);
  return { ...result, groupName: layerName, parentGroup: input.parent_group ?? null, groupPath: parseLayerPath(stdout) };
}

export async function moveLayer(input) {
  const { stdout, ...result } = await manageLayer(input, "move", validateMoveLayerInput);
  return { ...result, parentGroup: input.parent_group ?? null, layerPath: parseLayerPath(stdout) };
}

export async function renameLayer(input) {
  const { stdout, ...result } = await manageLayer(input, "rename", validateRenameLayerInput);
  return result;
}

export async function deleteLayer(input) {
  const { stdout, ...result } = await manageLayer(input, "delete", validateDeleteLayerInput);
  return result;
}

export async function setLayerVisibility(input) {
  const { stdout, ...result } = await manageLayer(input, "set_visibility", validateSetLayerVisibilityInput);
  return result;
}

// ASEPRITE_MCP_DISABLE_WARNINGS=1 turns the warnings off, for the A/B
// evaluation's no-review condition (eval/run_ab.js).
export function inspectWarnings(grid, env = process.env) {
  return env.ASEPRITE_MCP_DISABLE_WARNINGS === "1" ? [] : compositeWarnings(grid);
}

function parseInspectResult(stdout) {
  const line = stdout.split(/\r?\n/).find((candidate) => candidate.startsWith(INSPECT_RESULT_PREFIX));
  if (!line) {
    throw new Error(`Aseprite inspection did not return structured JSON.\nstdout:\n${stdout.trim() || "(no stdout)"}`);
  }
  try {
    const result = JSON.parse(line.slice(INSPECT_RESULT_PREFIX.length));
    return {
      ...result,
      composite_grid: result.composite_grid ?? null,
      composite_grid_legend: Array.isArray(result.composite_grid_legend) ? {} : (result.composite_grid_legend ?? {}),
      composite_grid_omitted: result.composite_grid_omitted ?? true,
      composite_warnings: inspectWarnings(result.composite_grid),
      tags: Array.isArray(result.tags) ? result.tags : [],
      layers: result.layers.map((layer) => ({ ...layer, parent: layer.parent ?? null })),
      colors: result.colors ?? [],
    };
  } catch (error) {
    throw new Error(`Aseprite inspection returned invalid JSON: ${error.message}`);
  }
}

export async function inspectSprite(input) {
  const { inputPath, frameIndex } = validateInspectSpriteInput(input);
  await assertExistingReadableSprite(inputPath);
  await access(ASEPRITE_EXECUTABLE, constants.X_OK).catch(() => {
    throw new Error(`Aseprite executable is unavailable: ${ASEPRITE_EXECUTABLE}`);
  });
  await access(INSPECT_SPRITE_SCRIPT, constants.R_OK).catch(() => {
    throw new Error(`Bundled Lua script is unavailable: ${INSPECT_SPRITE_SCRIPT}`);
  });
  let result;
  try {
    result = await executeFile(ASEPRITE_EXECUTABLE, [
      "--batch",
      "--script-param", `input_path=${inputPath}`,
      "--script-param", `max_pixels=${MAX_INSPECTED_PIXELS}`,
      "--script-param", `frame_index=${frameIndex}`,
      "--script", INSPECT_SPRITE_SCRIPT,
    ], {
      cwd: projectDirectory,
      maxBuffer: 1024 * 1024,
      timeout: 30_000,
    });
  } catch (error) {
    throw new Error(commandFailure(error));
  }

  return parseInspectResult(result.stdout);
}

async function assertPngExportTargets(inputPath, outputPath, overwrite = false) {
  await assertExistingReadableSprite(inputPath);
  await access(ASEPRITE_EXECUTABLE, constants.X_OK).catch(() => {
    throw new Error(`Aseprite executable is unavailable: ${ASEPRITE_EXECUTABLE}`);
  });
  await assertExportOutput(outputPath, overwrite);
}

async function assertExportOutput(outputPath, overwrite = false) {
  const outputDirectory = dirname(outputPath);
  await access(outputDirectory, constants.W_OK).catch(() => {
    throw new Error(`Output directory is not writable: ${outputDirectory}`);
  });
  let existing;
  try {
    existing = await lstat(outputPath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return;
  }
  if (!overwrite) throw new Error(`output_path already exists: ${outputPath}`);
  if (!existing.isFile() || existing.isSymbolicLink()) {
    throw new Error(`output_path exists and is not a regular, non-symbolic-link file: ${outputPath}`);
  }
}

async function exportedPngBytes(outputPath) {
  let outputInfo;
  try {
    outputInfo = await lstat(outputPath);
  } catch {
    throw new Error(`Aseprite exited successfully but did not create: ${outputPath}`);
  }
  if (!outputInfo.isFile() || outputInfo.isSymbolicLink() || outputInfo.size === 0) {
    throw new Error(`Aseprite output is not a non-empty regular file: ${outputPath}`);
  }
  return outputInfo.size;
}

export async function exportPng(input) {
  const { inputPath, outputPath } = validateExportPngInput(input);
  await assertPngExportTargets(inputPath, outputPath);
  try {
    await executeFile(ASEPRITE_EXECUTABLE, ["--batch", inputPath, "--frame-range", "0,0", "--save-as", outputPath], {
      cwd: projectDirectory,
      maxBuffer: 1024 * 1024,
      timeout: 30_000,
    });
  } catch (error) {
    throw new Error(commandFailure(error));
  }
  return { inputPath, outputPath, bytes: await exportedPngBytes(outputPath) };
}

async function previewSprite(input) {
  const { scale = DEFAULT_PREVIEW_SCALE, ...spriteInput } = parseToolInput(PREVIEW_SPRITE_INPUT_SCHEMA, input);
  const { inputPath, frameIndex } = validateInspectSpriteInput(spriteInput);
  await assertExistingReadableSprite(inputPath);
  const directory = await mkdtemp(join(tmpdir(), "aseprite-mcp-preview-"));
  const outputPath = join(directory, "preview.png");
  try {
    try {
      await executeFile(ASEPRITE_EXECUTABLE, [
        "--batch",
        "--script-param", `input_path=${inputPath}`,
        "--script-param", `output_path=${outputPath}`,
        "--script-param", `frame_index=${frameIndex}`,
        "--script-param", `scale=${scale}`,
        "--script-param", `max_pixels=${MAX_PREVIEW_PIXELS}`,
        "--script-param", `max_dimension=${MAX_PREVIEW_DIMENSION}`,
        "--script", PREVIEW_SPRITE_SCRIPT,
      ], { cwd: projectDirectory, maxBuffer: 1024 * 1024, timeout: 30_000 });
    } catch (error) {
      throw new Error(commandFailure(error));
    }
    if (await exportedPngBytes(outputPath) > MAX_PREVIEW_BYTES) {
      throw new Error(`Preview PNG exceeds ${MAX_PREVIEW_BYTES} bytes; choose a smaller scale`);
    }
    const png = await readFile(outputPath);
    if (png.length < 24 || !png.subarray(0, 8).equals(PNG_SIGNATURE) || png.toString("ascii", 12, 16) !== "IHDR") {
      throw new Error("Aseprite did not generate a valid preview PNG");
    }
    return { inputPath, frameIndex, scale, width: png.readUInt32BE(16), height: png.readUInt32BE(20), png };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

// Hard links publish only complete files and fail if another caller created the target. Filesystems
// without hard links (exFAT, FAT, many network shares) fall back to an exclusive copy.
const NO_HARD_LINK_CODES = new Set(["ENOTSUP", "EOPNOTSUPP", "EPERM", "EXDEV", "ENOSYS"]);
async function publishExclusive(source, target) {
  try {
    await link(source, target);
    return;
  } catch (error) {
    if (!NO_HARD_LINK_CODES.has(error.code)) throw error;
  }
  try {
    await copyFile(source, target, constants.COPYFILE_EXCL);
  } catch (error) {
    // Never remove a target that another caller created; only clean up a partial copy of ours.
    if (error.code !== "EEXIST") await rm(target, { force: true }).catch(() => {});
    throw error;
  }
}

async function exportSpritesheet(input) {
  const { inputPath, outputPath } = validateExportPngInput(input);
  const dataPath = `${outputPath.slice(0, -extname(outputPath).length)}.json`;
  await assertPngExportTargets(inputPath, outputPath);
  await assertExportOutput(dataPath);

  // Keep both intermediate files on the destination filesystem and retain their final names.
  const directory = await mkdtemp(join(dirname(outputPath), ".aseprite-mcp-sheet-"));
  const stagedPng = join(directory, basename(outputPath));
  const stagedData = join(directory, basename(dataPath));
  try {
    try {
      await executeFile(ASEPRITE_EXECUTABLE, [
        "--batch", "--list-tags", inputPath, "--sheet-type", "packed", "--format", "json-array",
        "--data", stagedData, "--sheet", stagedPng,
      ], { cwd: projectDirectory, maxBuffer: 1024 * 1024, timeout: 30_000 });
    } catch (error) {
      throw new Error(commandFailure(error));
    }
    const bytes = await exportedPngBytes(stagedPng);
    const data = JSON.parse(await readFile(stagedData, "utf8"));
    if (!Array.isArray(data?.frames) || data.frames.length === 0) {
      throw new Error("Aseprite did not generate frame metadata for the sprite sheet");
    }

    await publishExclusive(stagedPng, outputPath);
    try {
      await publishExclusive(stagedData, dataPath);
    } catch (error) {
      await rm(outputPath, { force: true }).catch(() => {});
      throw error;
    }
    return { inputPath, outputPath, dataPath, bytes, frameCount: data.frames.length };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function exportLayer(input) {
  const { inputPath, outputPath, layerName, frameIndex } = validateExportLayerInput(input);
  await assertPngExportTargets(inputPath, outputPath);
  await access(EXPORT_LAYER_SCRIPT, constants.R_OK).catch(() => {
    throw new Error(`Bundled Lua script is unavailable: ${EXPORT_LAYER_SCRIPT}`);
  });
  let result;
  try {
    result = await executeFile(ASEPRITE_EXECUTABLE, [
      "--batch",
      "--script-param", `input_path=${inputPath}`,
      "--script-param", `layer_name=${layerName}`,
      "--script-param", `output_path=${outputPath}`,
      "--script-param", `frame_index=${frameIndex}`,
      "--script", EXPORT_LAYER_SCRIPT,
    ], {
      cwd: projectDirectory,
      maxBuffer: 1024 * 1024,
      timeout: 30_000,
    });
  } catch (error) {
    throw new Error(commandFailure(error));
  }
  const line = result.stdout.split(/\r?\n/).find((candidate) => candidate.startsWith(EXPORT_LAYER_RESULT_PREFIX));
  if (!line) {
    throw new Error(`Aseprite layer export did not return the exported layer path.\nstdout:\n${result.stdout.trim() || "(no stdout)"}`);
  }
  const bytes = await exportedPngBytes(outputPath);
  return { inputPath, layerName, layerPath: line.slice(EXPORT_LAYER_RESULT_PREFIX.length), frameIndex, outputPath, bytes };
}

// Renders each job's selected layers to its own PNG in one Aseprite run and returns, per job,
// the full paths of the layers it resolved.
async function runLayerExportJobs(inputPath, jobs, frameIndex, overwrite) {
  for (const { output_path: outputPath } of jobs) await assertPngExportTargets(inputPath, outputPath, overwrite);
  await access(EXPORT_LAYERS_SCRIPT, constants.R_OK).catch(() => {
    throw new Error(`Bundled Lua script is unavailable: ${EXPORT_LAYERS_SCRIPT}`);
  });
  let result;
  try {
    result = await executeFile(ASEPRITE_EXECUTABLE, [
      "--batch",
      "--script-param", `input_path=${inputPath}`,
      "--script-param", `jobs_json=${JSON.stringify(jobs)}`,
      "--script-param", `frame_index=${frameIndex}`,
      "--script", EXPORT_LAYERS_SCRIPT,
    ], {
      cwd: projectDirectory,
      maxBuffer: 1024 * 1024,
      timeout: 30_000,
    });
  } catch (error) {
    throw new Error(commandFailure(error));
  }
  const line = result.stdout.split(/\r?\n/).find((candidate) => candidate.startsWith(EXPORT_LAYERS_RESULT_PREFIX));
  const layerPaths = line && JSON.parse(line.slice(EXPORT_LAYERS_RESULT_PREFIX.length));
  if (!Array.isArray(layerPaths) || layerPaths.length !== jobs.length) {
    throw new Error(`Aseprite layer export did not return the exported layer paths.\nstdout:\n${result.stdout.trim() || "(no stdout)"}`);
  }
  return layerPaths;
}

export async function exportLayers(input) {
  const { inputPath, outputDir, exports, frameIndex, overwrite } = validateExportLayersInput(input);
  const jobs = exports.map(({ layerName, outputPath }) => ({ layers: [layerName], output_path: outputPath }));
  const layerPaths = await runLayerExportJobs(inputPath, jobs, frameIndex, overwrite);
  const results = [];
  for (const [index, { layerName, outputPath }] of exports.entries()) {
    results.push({ layerName, layerPath: layerPaths[index][0], outputPath, bytes: await exportedPngBytes(outputPath) });
  }
  return { inputPath, outputDir, frameIndex, exports: results };
}

export async function exportComposite(input) {
  const { inputPath, outputPath, layers, frameIndex, overwrite } = validateExportCompositeInput(input);
  const [layerPaths] = await runLayerExportJobs(inputPath, [{ layers, output_path: outputPath }], frameIndex, overwrite);
  return { inputPath, layers, layerPaths, frameIndex, outputPath, bytes: await exportedPngBytes(outputPath) };
}

export async function startServer() {
  const server = new McpServer({ name: "aseprite-mcp", version: "0.1.0" });
  server.registerTool(
    "create_sprite",
    {
      title: "Create Aseprite Sprite",
      description: "Creates a new RGB .aseprite sprite using the bundled Lua script. Does not run arbitrary Lua.",
      inputSchema: CREATE_SPRITE_INPUT_SCHEMA,
      outputSchema: CREATE_SPRITE_SUCCESS_SCHEMA,
    },
    async (input) => {
      try {
        const result = await createSprite(input);
        const structuredContent = {
          ok: true,
          output_path: result.outputPath,
          bytes: result.bytes,
        };
        return {
          structuredContent,
          content: [{ type: "text", text: JSON.stringify(structuredContent) }],
        };
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.registerTool(
    "create_frame",
    {
      title: "Create Aseprite Frame",
      description: "Appends a frame to an existing .aseprite sprite. Omitting source_frame appends an empty frame; supplying a zero-based source_frame copies that frame's cels into independent, unlinked cels. Does not run arbitrary Lua.",
      inputSchema: CREATE_FRAME_INPUT_SCHEMA,
      outputSchema: CREATE_FRAME_SUCCESS_SCHEMA,
    },
    async (input) => {
      try {
        const result = await createFrame(input);
        const structuredContent = { ok: true, input_path: result.inputPath, frame_index: result.frameIndex, frame_count: result.frameCount };
        return { structuredContent, content: [{ type: "text", text: JSON.stringify(structuredContent) }] };
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.registerTool(
    "set_frame_duration",
    {
      title: "Set Aseprite Frame Duration",
      description: `Sets how long one zero-based frame_index is displayed, in whole milliseconds (1-${MAX_FRAME_DURATION_MS}). Other frames, pixels, and tags are unchanged. Does not run arbitrary Lua.`,
      inputSchema: SET_FRAME_DURATION_INPUT_SCHEMA,
      outputSchema: SET_FRAME_DURATION_SUCCESS_SCHEMA,
    },
    async (input) => {
      try {
        const result = await setFrameDuration(input);
        const structuredContent = { ok: true, input_path: result.inputPath, frame_index: result.frameIndex, duration_ms: result.durationMs };
        return { structuredContent, content: [{ type: "text", text: JSON.stringify(structuredContent) }] };
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.registerTool(
    "create_tag",
    {
      title: "Create Aseprite Animation Tag",
      description: `Creates a named animation tag covering the inclusive zero-based frame range from_frame..to_frame. direction is one of ${TAG_DIRECTIONS.join(", ")} (default forward). Rejects a name that already exists instead of replacing it. Does not run arbitrary Lua.`,
      inputSchema: CREATE_TAG_INPUT_SCHEMA,
      outputSchema: CREATE_TAG_SUCCESS_SCHEMA,
    },
    async (input) => {
      try {
        const result = await createTag(input);
        const structuredContent = { ok: true, input_path: result.inputPath, name: result.name, from_frame: result.fromFrame, to_frame: result.toFrame, direction: result.direction };
        return { structuredContent, content: [{ type: "text", text: JSON.stringify(structuredContent) }] };
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.registerTool(
    "create_layer",
    {
      title: "Create Aseprite Layer",
      description: "Creates a named image layer in an existing .aseprite sprite using the bundled Lua script. Omitting parent_group creates it at the root; otherwise parent_group must select an existing group by unique name or slash-separated path such as \"Character/Hair\". The name must not contain \"/\", which separates paths, and must be unique among its siblings only, so same-named variants may live in different groups. Returns the new layer_path. Does not run arbitrary Lua.",
      inputSchema: CREATE_LAYER_INPUT_SCHEMA,
      outputSchema: CREATE_LAYER_SUCCESS_SCHEMA,
    },
    async (input) => {
      try {
        const result = await createLayer(input);
        const structuredContent = { ok: true, input_path: result.inputPath, layer_name: result.layerName, parent_group: result.parentGroup, layer_path: result.layerPath };
        return { structuredContent, content: [{ type: "text", text: JSON.stringify(structuredContent) }] };
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.registerTool(
    "create_group",
    {
      title: "Create Aseprite Layer Group",
      description: "Creates a named group layer in an existing .aseprite sprite using the bundled Lua script. Omitting parent_group creates it at the root; otherwise parent_group must select an existing group by unique name or slash-separated path, which nests the new group. The name must not contain \"/\", which separates paths, and must be unique among its siblings. Returns the new group_path. Does not run arbitrary Lua.",
      inputSchema: CREATE_GROUP_INPUT_SCHEMA,
      outputSchema: CREATE_GROUP_SUCCESS_SCHEMA,
    },
    async (input) => {
      try {
        const result = await createGroup(input);
        const structuredContent = { ok: true, input_path: result.inputPath, group_name: result.groupName, parent_group: result.parentGroup, group_path: result.groupPath };
        return { structuredContent, content: [{ type: "text", text: JSON.stringify(structuredContent) }] };
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.registerTool(
    "move_layer",
    {
      title: "Move Aseprite Layer",
      description: "Moves one layer or group, selected by unique name or slash-separated path, into an existing group in an existing .aseprite sprite using the bundled Lua script. parent_group selects the target group by unique name or slash-separated path; omitting it moves the layer to the root. The moved layer lands on top of the target's children (a layer already in the target is left in place and the file is not rewritten) and keeps its cels, visibility, opacity, and blend mode. Its name must be unique among its new siblings, and a group cannot move into itself or its descendants. Returns the new layer_path. Does not run arbitrary Lua.",
      inputSchema: MOVE_LAYER_INPUT_SCHEMA,
      outputSchema: MOVE_LAYER_SUCCESS_SCHEMA,
    },
    async (input) => {
      try {
        const result = await moveLayer(input);
        const structuredContent = { ok: true, input_path: result.inputPath, layer_name: result.layerName, parent_group: result.parentGroup, layer_path: result.layerPath };
        return { structuredContent, content: [{ type: "text", text: JSON.stringify(structuredContent) }] };
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.registerTool(
    "rename_layer",
    {
      title: "Rename Aseprite Layer",
      description: "Renames one layer or group, selected by unique name or slash-separated path, in an existing .aseprite sprite using the bundled Lua script. The new name must not contain \"/\", which separates paths, and must be unique among its siblings. Does not run arbitrary Lua.",
      inputSchema: RENAME_LAYER_INPUT_SCHEMA,
      outputSchema: RENAME_LAYER_SUCCESS_SCHEMA,
    },
    async (input) => {
      try {
        const result = await renameLayer(input);
        const structuredContent = { ok: true, input_path: result.inputPath, layer_name: result.layerName, new_name: result.newName };
        return { structuredContent, content: [{ type: "text", text: JSON.stringify(structuredContent) }] };
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.registerTool(
    "delete_layer",
    {
      title: "Delete Aseprite Layer",
      description: "Deletes one layer or group (with its children), selected by unique name or slash-separated path, from an existing .aseprite sprite using the bundled Lua script. Does not run arbitrary Lua.",
      inputSchema: DELETE_LAYER_INPUT_SCHEMA,
      outputSchema: DELETE_LAYER_SUCCESS_SCHEMA,
    },
    async (input) => {
      try {
        const result = await deleteLayer(input);
        const structuredContent = { ok: true, input_path: result.inputPath, layer_name: result.layerName };
        return { structuredContent, content: [{ type: "text", text: JSON.stringify(structuredContent) }] };
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.registerTool(
    "set_layer_visibility",
    {
      title: "Set Aseprite Layer Visibility",
      description: "Sets visibility for one layer or group, selected by unique name or slash-separated path, in an existing .aseprite sprite using the bundled Lua script. Does not run arbitrary Lua.",
      inputSchema: SET_LAYER_VISIBILITY_INPUT_SCHEMA,
      outputSchema: SET_LAYER_VISIBILITY_SUCCESS_SCHEMA,
    },
    async (input) => {
      try {
        const result = await setLayerVisibility(input);
        const structuredContent = { ok: true, input_path: result.inputPath, layer_name: result.layerName, visible: result.visible };
        return { structuredContent, content: [{ type: "text", text: JSON.stringify(structuredContent) }] };
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.registerTool(
    "draw_pixels",
    {
      title: "Draw Aseprite Pixels",
      description: "Draws validated hex-color pixels into an existing .aseprite sprite using the bundled Lua script. layer_name selects an image layer by unique name or slash-separated path such as \"Hair/hair_001\"; an unmatched bare name creates a root layer, while an unmatched path or ambiguous name is rejected. Omitting frame_index targets frame zero. Does not run arbitrary Lua.",
      inputSchema: DRAW_PIXELS_INPUT_SCHEMA,
      outputSchema: DRAW_PIXELS_SUCCESS_SCHEMA,
    },
    async (input) => {
      try {
        const result = await drawPixels(input);
        const structuredContent = {
          ok: true,
          input_path: result.inputPath,
          pixel_count: result.pixelCount,
          layer_name: result.layerName,
        };
        return {
          structuredContent,
          content: [{ type: "text", text: JSON.stringify(structuredContent) }],
        };
      } catch (error) {
        return toolError(error);
      }
    },
  );

  for (const [name, title, description, inputSchema, operation] of [
    ["draw_rectangle", "Draw Aseprite Rectangle", "Draws a filled rectangle using validated coordinates and hex color.", DRAW_RECTANGLE_INPUT_SCHEMA, drawRectangle],
    ["draw_line", "Draw Aseprite Line", "Draws a Bresenham line using validated coordinates and hex color.", DRAW_LINE_INPUT_SCHEMA, drawLine],
    ["erase_pixels", "Erase Aseprite Pixels", "Erases validated pixels to transparency.", ERASE_PIXELS_INPUT_SCHEMA, erasePixels],
    ["fill_region", "Fill Aseprite Region", "Flood-fills a bounded connected region using a validated hex color.", FILL_REGION_INPUT_SCHEMA, fillRegion],
  ]) {
    server.registerTool(
      name,
      { title, description: `${description} layer_name selects an image layer by unique name or slash-separated path such as "Hair/hair_001"; an unmatched bare name creates a root layer, while an unmatched path or ambiguous name is rejected. Omitting layer_name targets the first image layer; omitting frame_index targets frame zero. Does not run arbitrary Lua.`, inputSchema, outputSchema: DRAW_PRIMITIVE_SUCCESS_SCHEMA },
      async (input) => {
        try {
          const result = await operation(input);
          const structuredContent = { ok: true, input_path: result.inputPath, pixel_count: result.pixelCount, layer_name: result.layerName };
          return { structuredContent, content: [{ type: "text", text: JSON.stringify(structuredContent) }] };
        } catch (error) {
          return toolError(error);
        }
      },
    );
  }

  server.registerTool(
    "replace_color",
    {
      title: "Replace Aseprite Color",
      description: "Replaces one exact visible RGB(A) color across frame-zero image layers, optionally scoped to one image layer selected by unique name or slash-separated path. Does not run arbitrary Lua.",
      inputSchema: REPLACE_COLOR_INPUT_SCHEMA,
      outputSchema: REPLACE_COLOR_SUCCESS_SCHEMA,
    },
    async (input) => {
      try {
        const result = await replaceColor(input);
        const structuredContent = { ok: true, input_path: result.inputPath, pixel_count: result.pixelCount, layer_name: result.layerName };
        return { structuredContent, content: [{ type: "text", text: JSON.stringify(structuredContent) }] };
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.registerTool(
    "inspect_sprite",
    {
      title: "Inspect Aseprite Sprite",
      description: "Reads an existing .aseprite sprite using the bundled Lua script and returns metadata (including every frame's durationMs, animation tags with their zero-based frame range and direction, and the layer hierarchy: each layer's type, slash-separated path, parent group path or null at the root, and whether it has a cel on the inspected frame), visible per-layer pixels, and the composited grid for one zero-based frame_index (default frame zero). composite_warnings lists detached pieces and enclosed transparent gaps found in that composite, each with its pixel count and location; confirm each is intended or correct it before handing the sprite over. Does not run arbitrary Lua or modify the sprite.",
      inputSchema: INSPECT_SPRITE_INPUT_SCHEMA,
      outputSchema: INSPECT_SPRITE_SUCCESS_SCHEMA,
    },
    async (input) => {
      try {
        const result = await inspectSprite(input);
        return {
          structuredContent: result,
          content: [{ type: "text", text: JSON.stringify(result) }],
        };
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.registerTool(
    "preview_sprite",
    {
      title: "Preview Aseprite Sprite",
      description: `Returns an inline transparent PNG of one composited frame using nearest-neighbor scaling. Defaults to frame zero and scale ${DEFAULT_PREVIEW_SCALE}; scale must be an integer from 1 to ${MAX_PREVIEW_SCALE}. The preview is limited to ${MAX_PREVIEW_DIMENSION} pixels per side, ${MAX_PREVIEW_PIXELS} pixels in total, and ${MAX_PREVIEW_BYTES} PNG bytes. Does not modify the source.`,
      inputSchema: PREVIEW_SPRITE_INPUT_SCHEMA,
      outputSchema: PREVIEW_SPRITE_SUCCESS_SCHEMA,
    },
    async (input) => {
      try {
        const { inputPath, frameIndex, scale, width, height, png } = await previewSprite(input);
        const structuredContent = { ok: true, input_path: inputPath, frame_index: frameIndex, scale, width, height };
        return {
          structuredContent,
          content: [
            { type: "text", text: JSON.stringify(structuredContent) },
            { type: "image", mimeType: "image/png", data: png.toString("base64") },
          ],
        };
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.registerTool(
    "export_spritesheet",
    {
      title: "Export Aseprite Sprite Sheet",
      description: "Exports all frames as a packed PNG sprite sheet and writes same-stem Aseprite JSON with frame bounds, durations, and animation tags. The input and PNG output paths must be absolute. Refuses to overwrite either output and does not modify the source.",
      inputSchema: EXPORT_PNG_INPUT_SCHEMA,
      outputSchema: EXPORT_SPRITESHEET_SUCCESS_SCHEMA,
    },
    async (input) => {
      try {
        const { inputPath, outputPath, dataPath, bytes, frameCount } = await exportSpritesheet(input);
        const structuredContent = { ok: true, input_path: inputPath, output_path: outputPath, bytes, data_path: dataPath, frame_count: frameCount };
        return { structuredContent, content: [{ type: "text", text: JSON.stringify(structuredContent) }] };
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.registerTool(
    "export_png",
    {
      title: "Export Aseprite Sprite as PNG",
      description: "Exports frame zero of an existing .aseprite sprite to a new PNG file using Aseprite's non-interactive batch mode. Refuses to overwrite an existing output path.",
      inputSchema: EXPORT_PNG_INPUT_SCHEMA,
      outputSchema: EXPORT_PNG_SUCCESS_SCHEMA,
    },
    async (input) => {
      try {
        const result = await exportPng(input);
        const structuredContent = { ok: true, input_path: result.inputPath, output_path: result.outputPath, bytes: result.bytes };
        return { structuredContent, content: [{ type: "text", text: JSON.stringify(structuredContent) }] };
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.registerTool(
    "export_layer",
    {
      title: "Export Aseprite Layer as PNG",
      description: "Exports one layer or group of an existing .aseprite sprite to a new transparent PNG at the sprite's full canvas size, so separately exported parts stack at the same origin. layer_name is either a unique layer name or a slash-separated path from the root such as \"eyes/eyes_01\". The target and its parent groups are rendered even if hidden; every other layer is excluded, and a group target respects its children's visibility, order, opacity, and blend modes. Omitting frame_index exports frame zero. Does not modify the source sprite or overwrite an existing output path. Does not run arbitrary Lua.",
      inputSchema: EXPORT_LAYER_INPUT_SCHEMA,
      outputSchema: EXPORT_LAYER_SUCCESS_SCHEMA,
    },
    async (input) => {
      try {
        const result = await exportLayer(input);
        const structuredContent = { ok: true, input_path: result.inputPath, layer_name: result.layerName, layer_path: result.layerPath, frame_index: result.frameIndex, output_path: result.outputPath, bytes: result.bytes };
        return { structuredContent, content: [{ type: "text", text: JSON.stringify(structuredContent) }] };
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.registerTool(
    "export_layers",
    {
      title: "Export Aseprite Layers as PNGs",
      description: "Exports several layers or groups of an existing .aseprite sprite in one call, each to its own transparent PNG at the sprite's full canvas size so the parts stack at the same origin. Each entry in layers is a unique layer name or a slash-separated path and follows export_layer's rules: hidden targets still render, every other layer is excluded. Each part is written to output_dir as <entry>.png with \"/\" and backslashes replaced by \"__\", so \"hair_back/hair_01\" becomes hair_back__hair_01.png. Every target is resolved before any file is written. Omitting frame_index exports frame zero. Existing files are only replaced when overwrite is true. Does not modify the source sprite. Does not run arbitrary Lua.",
      inputSchema: EXPORT_LAYERS_INPUT_SCHEMA,
      outputSchema: EXPORT_LAYERS_SUCCESS_SCHEMA,
    },
    async (input) => {
      try {
        const result = await exportLayers(input);
        const structuredContent = {
          ok: true,
          input_path: result.inputPath,
          output_dir: result.outputDir,
          frame_index: result.frameIndex,
          exports: result.exports.map((entry) => ({ layer_name: entry.layerName, layer_path: entry.layerPath, output_path: entry.outputPath, bytes: entry.bytes })),
        };
        return { structuredContent, content: [{ type: "text", text: JSON.stringify(structuredContent) }] };
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.registerTool(
    "export_composite",
    {
      title: "Export Aseprite Layer Composite as PNG",
      description: "Exports one transparent PNG at the sprite's full canvas size that composites only the listed layers or groups, such as one chosen look of a modular character. Each entry in layers is a unique layer name or a slash-separated path. Listed layers and their parent groups render even if hidden, a listed group respects its children's visibility, and every other layer is excluded. Layers stack in the sprite's own order, not the order listed, with their opacity and blend modes. Visibility changes are never saved to the source sprite, so no restore step is needed. Omitting frame_index exports frame zero. An existing output_path is only replaced when overwrite is true. Does not run arbitrary Lua.",
      inputSchema: EXPORT_COMPOSITE_INPUT_SCHEMA,
      outputSchema: EXPORT_COMPOSITE_SUCCESS_SCHEMA,
    },
    async (input) => {
      try {
        const result = await exportComposite(input);
        const structuredContent = { ok: true, input_path: result.inputPath, layers: result.layers, layer_paths: result.layerPaths, frame_index: result.frameIndex, output_path: result.outputPath, bytes: result.bytes };
        return { structuredContent, content: [{ type: "text", text: JSON.stringify(structuredContent) }] };
      } catch (error) {
        return toolError(error);
      }
    },
  );

  await server.connect(new StdioServerTransport());
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  startServer().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
