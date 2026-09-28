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
const INSPECT_SPRITE_SCRIPT = resolve(projectDirectory, "scripts/inspect_sprite.lua");
const MAX_DIMENSION = 16384;
const MAX_PIXELS = 4096;
const MAX_INSPECTED_PIXELS = 4096;
const HEX_COLOR = /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/;
const INSPECT_RESULT_PREFIX = "__ASEPRITE_MCP_INSPECT_JSON__";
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
const INSPECT_SPRITE_SUCCESS_SCHEMA = z.strictObject({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  colorMode: z.string(),
  frameCount: z.number().int().positive(),
  inspectedFrame: z.number().int().nonnegative(),
  layers: z.array(z.strictObject({
    name: z.string(),
    type: z.string(),
    visible: z.boolean(),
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
});

export function validateCreateSpriteInput({ width, height, output_path: outputPath }) {
  for (const [name, value] of [["width", width], ["height", height]]) {
    if (!Number.isInteger(value) || value < 1 || value > MAX_DIMENSION) {
      throw new Error(`${name} must be an integer between 1 and ${MAX_DIMENSION}`);
    }
  }

  if (typeof outputPath !== "string" || !isAbsolute(outputPath)) {
    throw new Error("output_path must be an absolute path");
  }

  const resolvedOutputPath = resolve(outputPath);
  if (extname(resolvedOutputPath).toLowerCase() !== ".aseprite") {
    throw new Error("output_path must end with .aseprite");
  }

  return { width, height, outputPath: resolvedOutputPath };
}

export function validateDrawPixelsInput({ input_path: inputPath, pixels, layer_name: layerName }) {
  if (typeof inputPath !== "string" || !isAbsolute(inputPath)) {
    throw new Error("input_path must be an absolute path");
  }
  const resolvedInputPath = resolve(inputPath);
  if (extname(resolvedInputPath).toLowerCase() !== ".aseprite") {
    throw new Error("input_path must end with .aseprite");
  }
  if (!Array.isArray(pixels) || pixels.length === 0 || pixels.length > MAX_PIXELS) {
    throw new Error(`pixels must be a non-empty array with at most ${MAX_PIXELS} items`);
  }
  for (const [index, pixel] of pixels.entries()) {
    if (!pixel || typeof pixel !== "object" || Array.isArray(pixel)) {
      throw new Error(`pixels[${index}] must be an object`);
    }
    if (!Number.isInteger(pixel.x) || !Number.isInteger(pixel.y)) {
      throw new Error(`pixels[${index}].x and pixels[${index}].y must be integers`);
    }
    if (typeof pixel.color !== "string" || !HEX_COLOR.test(pixel.color)) {
      throw new Error(`pixels[${index}].color must be #RRGGBB or #RRGGBBAA`);
    }
  }
  if (layerName !== undefined &&
      (typeof layerName !== "string" || layerName.length === 0 || layerName.length > 128 || /[\u0000-\u001f]/.test(layerName))) {
    throw new Error("layer_name must be a non-empty printable string up to 128 characters");
  }
  return { inputPath: resolvedInputPath, pixels, layerName };
}

export function validateInspectSpriteInput({ input_path: inputPath }) {
  if (typeof inputPath !== "string" || !isAbsolute(inputPath)) {
    throw new Error("input_path must be an absolute path");
  }
  const resolvedInputPath = resolve(inputPath);
  if (extname(resolvedInputPath).toLowerCase() !== ".aseprite") {
    throw new Error("input_path must end with .aseprite");
  }
  return { inputPath: resolvedInputPath };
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
  const { inputPath, pixels, layerName } = validateDrawPixelsInput(input);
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

function parseInspectResult(stdout) {
  const line = stdout.split(/\r?\n/).find((candidate) => candidate.startsWith(INSPECT_RESULT_PREFIX));
  if (!line) {
    throw new Error(`Aseprite inspection did not return structured JSON.\nstdout:\n${stdout.trim() || "(no stdout)"}`);
  }
  try {
    return JSON.parse(line.slice(INSPECT_RESULT_PREFIX.length));
  } catch (error) {
    throw new Error(`Aseprite inspection returned invalid JSON: ${error.message}`);
  }
}

export async function inspectSprite(input) {
  const { inputPath } = validateInspectSpriteInput(input);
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

export async function startServer() {
  const server = new McpServer({ name: "aseprite-mcp", version: "0.1.0" });
  server.registerTool(
    "create_sprite",
    {
      title: "Create Aseprite Sprite",
      description: "Creates a new RGB .aseprite sprite using the bundled Lua script. Does not run arbitrary Lua.",
      inputSchema: z.strictObject({
        width: z.number().int().min(1).max(MAX_DIMENSION),
        height: z.number().int().min(1).max(MAX_DIMENSION),
        output_path: z.string(),
      }),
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
    "draw_pixels",
    {
      title: "Draw Aseprite Pixels",
      description: "Draws validated hex-color pixels into an existing .aseprite sprite using the bundled Lua script. Does not run arbitrary Lua.",
      inputSchema: z.strictObject({
        input_path: z.string(),
        pixels: z.array(z.strictObject({
          x: z.number().int(),
          y: z.number().int(),
          color: z.string().regex(HEX_COLOR),
        })).min(1).max(MAX_PIXELS),
        layer_name: z.string().min(1).max(128).regex(/^[^\u0000-\u001f]+$/).optional(),
      }),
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

  server.registerTool(
    "inspect_sprite",
    {
      title: "Inspect Aseprite Sprite",
      description: "Reads an existing .aseprite sprite using the bundled Lua script and returns frame-zero metadata plus visible per-layer pixels. Does not run arbitrary Lua or modify the sprite.",
      inputSchema: z.strictObject({
        input_path: z.string(),
      }),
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

  await server.connect(new StdioServerTransport());
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  startServer().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
