import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, extname, isAbsolute, resolve } from "node:path";
import { existsSync } from "node:fs";
import { access, lstat } from "node:fs/promises";
import { constants } from "node:fs";
import { homedir } from "node:os";
import { promisify } from "node:util";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import * as z from "zod/v4";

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
const MANAGE_LAYERS_SCRIPT = resolve(projectDirectory, "scripts/manage_layers.lua");
const REPLACE_COLOR_SCRIPT = resolve(projectDirectory, "scripts/replace_color.lua");
const CREATE_FRAME_SCRIPT = resolve(projectDirectory, "scripts/create_frame.lua");
const MAX_DIMENSION = 16384;
const MAX_PIXELS = 4096;
const MAX_INSPECTED_PIXELS = 4096;
const HEX_COLOR = /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/;
const INSPECT_RESULT_PREFIX = "__ASEPRITE_MCP_INSPECT_JSON__";
const DRAW_RESULT_PREFIX = "__ASEPRITE_MCP_DRAW_RESULT__";
const REPLACE_COLOR_RESULT_PREFIX = "__ASEPRITE_MCP_REPLACE_COLOR_RESULT__";
const CREATE_FRAME_RESULT_PREFIX = "__ASEPRITE_MCP_CREATE_FRAME__";
const dimensionSchema = (name) => z.number({ error: `${name} must be an integer between 1 and ${MAX_DIMENSION}` })
  .int({ error: `${name} must be an integer between 1 and ${MAX_DIMENSION}` })
  .min(1, { error: `${name} must be an integer between 1 and ${MAX_DIMENSION}` })
  .max(MAX_DIMENSION, { error: `${name} must be an integer between 1 and ${MAX_DIMENSION}` });
const coordinateSchema = (name) => z.number({ error: `${name} must be an integer` })
  .int({ error: `${name} must be an integer` });
const colorSchema = z.string({ error: "color must be #RRGGBB or #RRGGBBAA" })
  .regex(HEX_COLOR, { error: "color must be #RRGGBB or #RRGGBBAA" });
const LAYER_NAME_SCHEMA = z.string({ error: "layer_name must be a non-empty printable string up to 128 characters" })
  .min(1, { error: "layer_name must be a non-empty printable string up to 128 characters" })
  .max(128, { error: "layer_name must be a non-empty printable string up to 128 characters" })
  .regex(/^[^\u0000-\u001f\u007f-\u009f]+$/, { error: "layer_name must be a non-empty printable string up to 128 characters" });
const OPTIONAL_LAYER_SCHEMA = LAYER_NAME_SCHEMA.optional();
const frameIndexSchema = (name) => z.number({ error: `${name} must be a non-negative integer` })
  .int({ error: `${name} must be a non-negative integer` })
  .min(0, { error: `${name} must be a non-negative integer` })
  .optional();
const OPTIONAL_FRAME_INDEX_SCHEMA = frameIndexSchema("frame_index");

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
export const CREATE_LAYER_INPUT_SCHEMA = z.strictObject({
  input_path: z.string(),
  layer_name: LAYER_NAME_SCHEMA,
});
export const RENAME_LAYER_INPUT_SCHEMA = z.strictObject({
  input_path: z.string(),
  layer_name: LAYER_NAME_SCHEMA,
  new_name: LAYER_NAME_SCHEMA,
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
  layers: z.array(z.strictObject({
    name: z.string(),
    type: z.string(),
    visible: z.boolean(),
    hasCel: z.boolean(),
  })),
  pixels: z.array(z.strictObject({
    layer: z.string(),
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
const CREATE_LAYER_SUCCESS_SCHEMA = z.strictObject({
  ok: z.literal(true),
  input_path: z.string(),
  layer_name: z.string(),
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

function validateLayerOperationInput(schema, input) {
  const parsed = parseToolInput(schema, input);
  const { input_path: inputPath, layer_name: layerName, new_name: newName, visible } = parsed;
  if (!isAbsolute(inputPath)) {
    throw new Error("input_path must be an absolute path");
  }
  const resolvedInputPath = resolve(inputPath);
  if (extname(resolvedInputPath).toLowerCase() !== ".aseprite") {
    throw new Error("input_path must end with .aseprite");
  }
  return { inputPath: resolvedInputPath, layerName, ...(newName === undefined ? {} : { newName }), ...(visible === undefined ? {} : { visible }) };
}

export function validateCreateLayerInput(input) {
  return validateLayerOperationInput(CREATE_LAYER_INPUT_SCHEMA, input);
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

async function manageLayer(input, operation, validateInput) {
  const { inputPath, layerName, newName, visible } = validateInput(input);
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
    "--script", MANAGE_LAYERS_SCRIPT,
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
  return { inputPath, layerName, ...(newName === undefined ? {} : { newName }), ...(visible === undefined ? {} : { visible }) };
}

export async function createLayer(input) {
  return manageLayer(input, "create", validateCreateLayerInput);
}

export async function renameLayer(input) {
  return manageLayer(input, "rename", validateRenameLayerInput);
}

export async function deleteLayer(input) {
  return manageLayer(input, "delete", validateDeleteLayerInput);
}

export async function setLayerVisibility(input) {
  return manageLayer(input, "set_visibility", validateSetLayerVisibilityInput);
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

export async function exportPng(input) {
  const { inputPath, outputPath } = validateExportPngInput(input);
  const outputDirectory = dirname(outputPath);
  await assertExistingReadableSprite(inputPath);
  await access(ASEPRITE_EXECUTABLE, constants.X_OK).catch(() => {
    throw new Error(`Aseprite executable is unavailable: ${ASEPRITE_EXECUTABLE}`);
  });
  await access(outputDirectory, constants.W_OK).catch(() => {
    throw new Error(`Output directory is not writable: ${outputDirectory}`);
  });
  try {
    await lstat(outputPath);
    throw new Error(`output_path already exists: ${outputPath}`);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  try {
    await executeFile(ASEPRITE_EXECUTABLE, ["--batch", inputPath, "--frame-range", "0,0", "--save-as", outputPath], {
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
  if (!outputInfo.isFile() || outputInfo.isSymbolicLink() || outputInfo.size === 0) {
    throw new Error(`Aseprite output is not a non-empty regular file: ${outputPath}`);
  }
  return { inputPath, outputPath, bytes: outputInfo.size };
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
    "create_layer",
    {
      title: "Create Aseprite Layer",
      description: "Creates a named image layer in an existing .aseprite sprite using the bundled Lua script. Does not run arbitrary Lua.",
      inputSchema: CREATE_LAYER_INPUT_SCHEMA,
      outputSchema: CREATE_LAYER_SUCCESS_SCHEMA,
    },
    async (input) => {
      try {
        const result = await createLayer(input);
        const structuredContent = { ok: true, input_path: result.inputPath, layer_name: result.layerName };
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
      description: "Renames one exactly matched layer in an existing .aseprite sprite using the bundled Lua script. Does not run arbitrary Lua.",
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
      description: "Deletes one exactly matched layer from an existing .aseprite sprite using the bundled Lua script. Does not run arbitrary Lua.",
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
      description: "Sets visibility for one exactly matched layer in an existing .aseprite sprite using the bundled Lua script. Does not run arbitrary Lua.",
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
      description: "Draws validated hex-color pixels into an existing .aseprite sprite using the bundled Lua script. Omitting frame_index targets frame zero. Does not run arbitrary Lua.",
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
      { title, description: `${description} Omitting layer_name targets the first image layer; omitting frame_index targets frame zero. Does not run arbitrary Lua.`, inputSchema, outputSchema: DRAW_PRIMITIVE_SUCCESS_SCHEMA },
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
      description: "Replaces one exact visible RGB(A) color across frame-zero image layers, optionally scoped to one named layer. Does not run arbitrary Lua.",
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
      description: "Reads an existing .aseprite sprite using the bundled Lua script and returns metadata (including every frame's durationMs and whether each layer has a cel on the inspected frame), visible per-layer pixels, and the composited grid for one zero-based frame_index (default frame zero). Does not run arbitrary Lua or modify the sprite.",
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

  await server.connect(new StdioServerTransport());
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  startServer().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
