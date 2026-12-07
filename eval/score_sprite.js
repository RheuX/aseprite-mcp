// Scores the composited frame of a sprite for the mechanical defects the
// AGENTS.md review loop looks for, so runs with and without the loop can be
// compared by numbers instead of by eye.
//
// Usage: node eval/score_sprite.js /abs/path/a.aseprite [/abs/path/b.aseprite ...]
// Prints one JSON object per sprite.

import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { scoreGrid } from "../composite_audit.js";
import { inspectSprite } from "../server.js";

export async function scoreSprite(inputPath, frameIndex = 0) {
  const result = await inspectSprite({ input_path: resolve(inputPath), frame_index: frameIndex });
  const score = scoreGrid(result.composite_grid);
  return {
    input_path: resolve(inputPath),
    frame_index: frameIndex,
    ...score,
    outline_color: result.composite_grid_legend[score.outline_symbol] ?? null,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const paths = process.argv.slice(2);
  if (paths.length === 0) {
    console.error("usage: node eval/score_sprite.js <sprite.aseprite> [...]");
    process.exitCode = 1;
  }
  for (const path of paths) {
    try {
      console.log(JSON.stringify(await scoreSprite(path)));
    } catch (error) {
      console.log(JSON.stringify({ input_path: resolve(path), error: error.message }));
      process.exitCode = 1;
    }
  }
}
