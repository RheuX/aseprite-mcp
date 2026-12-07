// Mechanical checks on a composite_grid (rows of symbols, "." = transparent).
// Shared by inspect_sprite (as warnings) and eval/score_sprite.js (as scores).

const TRANSPARENT = ".";
const STRAY_MAX_SIZE = 2;
const MAX_WARNINGS = 10;
const NEIGHBOURS_4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const NEIGHBOURS_8 = [...NEIGHBOURS_4, [1, 1], [1, -1], [-1, 1], [-1, -1]];

// Flood-fills every region of cells matching `include`; returns each region's
// pixel coordinates.
function regions(width, height, include, neighbours) {
  const seen = new Uint8Array(width * height);
  const found = [];
  for (let start = 0; start < width * height; start += 1) {
    if (seen[start] || !include(start)) continue;
    seen[start] = 1;
    const stack = [start];
    const members = [];
    while (stack.length) {
      const index = stack.pop();
      const x = index % width;
      const y = (index - x) / width;
      members.push([x, y]);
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

function analyzeGrid(grid) {
  if (!Array.isArray(grid) || grid.length === 0) {
    throw new Error("composite_grid is missing; the sprite is too large for grid scoring");
  }
  const rows = grid.map((row) => Array.from(row));
  const height = rows.length;
  const width = rows[0].length;
  const cells = rows.flat();
  const opaque = (index) => cells[index] !== TRANSPARENT;
  const transparentAt = (x, y) => x < 0 || y < 0 || x >= width || y >= height || cells[y * width + x] === TRANSPARENT;

  // 8-connected: in pixel art a diagonal step still reads as one shape.
  const components = regions(width, height, opaque, NEIGHBOURS_8).sort((a, b) => b.length - a.length);
  // 4-connected: background leaking through a diagonal step is not enclosed.
  const holes = regions(width, height, (index) => !opaque(index), NEIGHBOURS_4).filter((members) =>
    members.every(([x, y]) => x > 0 && y > 0 && x < width - 1 && y < height - 1),
  );

  const edgeSymbols = [];
  cells.forEach((cell, index) => {
    if (cell === TRANSPARENT) return;
    const x = index % width;
    const y = (index - x) / width;
    if (NEIGHBOURS_4.some(([dx, dy]) => transparentAt(x + dx, y + dy))) edgeSymbols.push(cell);
  });

  return { width, height, cells, components, holes, edgeSymbols };
}

/**
 * Counts for comparing sprites:
 * - components: 8-connected groups of opaque pixels.
 * - stray_pixels: opaque pixels in components of at most 2 pixels.
 * - holes / hole_pixels: transparent regions enclosed by the sprite.
 * - outline_symbol: the symbol most common on the silhouette edge.
 * - outline_gaps: edge pixels that are not the outline symbol. Only meaningful
 *   for sprites drawn with a single-colour outline.
 */
export function scoreGrid(grid) {
  const { width, height, cells, components, holes, edgeSymbols } = analyzeGrid(grid);
  const counts = new Map();
  for (const symbol of edgeSymbols) counts.set(symbol, (counts.get(symbol) ?? 0) + 1);
  const outlineSymbol = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  return {
    width,
    height,
    opaque_pixels: cells.filter((cell) => cell !== TRANSPARENT).length,
    components: components.length,
    stray_pixels: components
      .filter((members) => members.length <= STRAY_MAX_SIZE)
      .reduce((sum, members) => sum + members.length, 0),
    holes: holes.length,
    hole_pixels: holes.reduce((sum, members) => sum + members.length, 0),
    outline_symbol: outlineSymbol,
    outline_gaps: edgeSymbols.filter((symbol) => symbol !== outlineSymbol).length,
  };
}

function describeArea(members) {
  const xs = members.map(([x]) => x);
  const ys = members.map(([, y]) => y);
  const span = (min, max) => (min === max ? `${min}` : `${min}-${max}`);
  const pixels = members.length === 1 ? "1 px" : `${members.length} px`;
  return `${pixels} at x ${span(Math.min(...xs), Math.max(...xs))}, y ${span(Math.min(...ys), Math.max(...ys))}`;
}

/**
 * Plain-language warnings about detached pieces and enclosed transparent gaps
 * in the composite. These can be intended (smoke, a handle opening), so each
 * one asks for confirmation rather than declaring a defect.
 */
export function compositeWarnings(grid) {
  if (!Array.isArray(grid) || grid.length === 0) return [];
  const { components, holes } = analyzeGrid(grid);
  const warnings = [
    ...components.slice(1).map((members) =>
      `Detached piece: ${describeArea(members)}, not connected to the main shape. Confirm it is intended or connect it.`),
    ...holes.map((members) =>
      `Enclosed transparent gap: ${describeArea(members)}, surrounded by the sprite. Confirm it is intended or fill it.`),
  ];
  if (warnings.length <= MAX_WARNINGS) return warnings;
  return [...warnings.slice(0, MAX_WARNINGS), `${warnings.length - MAX_WARNINGS} more warnings not shown.`];
}
