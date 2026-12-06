// Scores the composited frame of a sprite for the mechanical defects the
// AGENTS.md review loop looks for, so runs with and without the loop can be
// compared by numbers instead of by eye.
//
// Usage: node eval/score_sprite.js /abs/path/a.aseprite [/abs/path/b.aseprite ...]
// Prints one JSON object per sprite.

import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { inspectSprite } from "../server.js";

const TRANSPARENT = ".";
const STRAY_MAX_SIZE = 2;
const NEIGHBOURS_4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const NEIGHBOURS_8 = [...NEIGHBOURS_4, [1, 1], [1, -1], [-1, 1], [-1, -1]];

// Flood-fills every region of cells matching `include`, returning region sizes.
function regions(cells, width, height, include, neighbours) {
  const seen = new Uint8Array(width * height);
  const found = [];
  for (let start = 0; start < width * height; start += 1) {
    if (seen[start] || !include(start)) continue;
    seen[start] = 1;
    const stack = [start];
    const members = [];
    while (stack.length) {
      const index = stack.pop();
      members.push(index);
      const x = index % width;
      const y = (index - x) / width;
      for (const [dx, dy] of neighbours) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const next = ny * width + nx;
        if (!seen[next] && include(next)) {
          seen[next] = 1;
          stack.push(next);
        }
      }
    }
    found.push(members);
  }
  return found;
}

/**
 * Scores a composite_grid (rows of symbols, "." = transparent).
 *
 * - components: 8-connected groups of opaque pixels. More than one usually
 *   means a detached piece, unless the design is meant to have several parts.
 * - stray_pixels: opaque pixels in components of at most 2 pixels.
 * - holes / hole_pixels: transparent regions (4-connected) that cannot reach
 *   the canvas edge, i.e. gaps enclosed by the silhouette. Intended holes
 *   (a ring, a donut) also count, so read this next to the design.
 * - outline_symbol: the symbol most common on the silhouette edge.
 * - outline_gaps: edge pixels (opaque, touching transparency or the canvas
 *   edge) that are not the outline symbol: places where the outline is broken.
 */
export function scoreGrid(grid) {
  if (!Array.isArray(grid) || grid.length === 0) {
    throw new Error("composite_grid is missing; the sprite is too large for grid scoring");
  }
  const rows = grid.map((row) => Array.from(row));
  const height = rows.length;
  const width = rows[0].length;
  const cells = rows.flat();
  const opaque = (index) => cells[index] !== TRANSPARENT;
  const transparentAt = (x, y) => x < 0 || y < 0 || x >= width || y >= height || cells[y * width + x] === TRANSPARENT;

  const opaquePixels = cells.filter((cell) => cell !== TRANSPARENT).length;
  const components = regions(cells, width, height, opaque, NEIGHBOURS_8);
  const strayPixels = components
    .filter((members) => members.length <= STRAY_MAX_SIZE)
    .reduce((sum, members) => sum + members.length, 0);

  const holes = regions(cells, width, height, (index) => !opaque(index), NEIGHBOURS_4).filter((members) =>
    members.every((index) => {
      const x = index % width;
      const y = (index - x) / width;
      return x > 0 && y > 0 && x < width - 1 && y < height - 1;
    }),
  );

  const edgeSymbols = [];
  cells.forEach((cell, index) => {
    if (cell === TRANSPARENT) return;
    const x = index % width;
    const y = (index - x) / width;
    if (NEIGHBOURS_4.some(([dx, dy]) => transparentAt(x + dx, y + dy))) edgeSymbols.push(cell);
  });
  const counts = new Map();
  for (const symbol of edgeSymbols) counts.set(symbol, (counts.get(symbol) ?? 0) + 1);
  const outlineSymbol = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const outlineGaps = edgeSymbols.filter((symbol) => symbol !== outlineSymbol).length;

  return {
    width,
    height,
    opaque_pixels: opaquePixels,
    components: components.length,
    stray_pixels: strayPixels,
    holes: holes.length,
    hole_pixels: holes.reduce((sum, members) => sum + members.length, 0),
    outline_symbol: outlineSymbol,
    outline_gaps: outlineGaps,
  };
}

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
