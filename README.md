# aseprite-mcp

Let AI agents draw, animate, and review pixel art in
[Aseprite](https://www.aseprite.org/).

`aseprite-mcp` is a local [MCP](https://modelcontextprotocol.io/) server that
gives Claude Code, Codex, and other MCP clients a safe set of tools for
creating sprites, organizing layers, building animations, and exporting PNGs
and sprite sheets. It drives your own Aseprite install in batch mode through
bundled Lua scripts.

**What makes it different: agents can check their own work.** `inspect_sprite`
returns the composited image as a compact character grid, and
`preview_sprite` returns a magnified PNG the agent can look at. Together they
let an agent spot gaps, stray pixels, and broken outlines and fix them before
handing the sprite over. See [the composite audit](#required-composite-audit-for-sprite-artwork).

**Safe by design.** It never runs caller-provided Lua, only accepts absolute
paths, refuses to overwrite files unless asked, and fails instead of guessing
when a layer name is ambiguous.

> Status: early (v0.1.0). Tested on macOS. Windows and Linux should work with
> `ASEPRITE_PATH` set, but are untested.

## Quick start

You need Node.js 22+ and a local copy of Aseprite.

```sh
git clone https://github.com/RheuX/aseprite-mcp.git
cd aseprite-mcp
npm install
```

Then register it with your client, pointing `ASEPRITE_PATH` at the Aseprite
executable:

```sh
# Claude Code
claude mcp add --scope user aseprite-mcp \
  -e ASEPRITE_PATH="/Applications/Aseprite.app/Contents/MacOS/aseprite" \
  -- node "$PWD/server.js"
```

Then ask your agent something like *"Create a 16×16 pixel-art heart at
/tmp/heart.aseprite, review the composite, and export it to PNG."* See
[Connect Codex](#connect-codex) for Codex, and
[Requirements](#requirements) for more setup options.

## Tools

- `create_sprite` — create a new RGB `.aseprite` file.
- `draw_pixels` — draw validated hex-color pixels into an existing sprite.
- `draw_rectangle` — draw a filled rectangle with one compact call.
- `draw_line` — draw a Bresenham line with one compact call.
- `erase_pixels` — deterministically make selected pixels transparent.
- `fill_region` — flood-fill one bounded connected region.
- `replace_color` — replace one exact visible RGB(A) color across frame-zero image layers.
- `inspect_sprite` — read metadata, visible per-layer pixels, and composited color usage for one frame (frame zero by default); `composite_warnings` flags detached pieces and enclosed transparent gaps in the composite, with their location.
- `preview_sprite` — view the transparent composite of any frame as an inline, nearest-neighbor PNG.
- `create_frame` — append an empty frame, or a copy of an existing frame.
- `set_frame_duration` — set how long one frame is displayed, in milliseconds.
- `create_tag` — name an inclusive frame range as an animation tag with a playback direction.
- `create_layer` — add a named image layer to an existing sprite, optionally inside a group.
- `create_group` — add a named group layer, optionally nested inside another group.
- `move_layer` — move an existing layer or group into a group, or back to the root.
- `rename_layer` — rename one exactly matched layer or group.
- `delete_layer` — delete one exactly matched layer or group.
- `set_layer_visibility` — show or hide one exactly matched layer or group.
- `export_png` — export frame zero of an existing sprite to a new PNG file.
- `export_spritesheet` — export a packed PNG atlas and Aseprite JSON with frame bounds, durations, and animation tags.
- `export_layer` — export one layer or group to a new full-canvas transparent PNG.
- `export_layers` — export several layers or groups in one call, one
  full-canvas transparent PNG each.
- `export_composite` — export one PNG of only the listed layers, such as one
  character look, without changing the saved visibility.

## Requirements

- Node.js 22 or later
- A local Aseprite installation that supports batch Lua scripts

For local development, copy the committed example and set `ASEPRITE_PATH` to
the Aseprite executable:

```sh
cp .env.example .env
# Edit .env, then run either command below.
```

```ini
ASEPRITE_PATH="/path/to/Aseprite.app/Contents/MacOS/aseprite"
```

Node 22 loads `.env` through its built-in `--env-file-if-exists` option in the
`npm start` and `npm run test:integration` scripts; no `dotenv` dependency is
used. You may also set the variable directly in the process environment:

```sh
export ASEPRITE_PATH="/path/to/Aseprite.app/Contents/MacOS/aseprite"
```

`ASEPRITE_PATH` always takes precedence. If it is unset, the server looks for
Aseprite in `/Applications` and `~/Applications` on macOS. There is no
automatic detection on Windows or Linux, so `ASEPRITE_PATH` is required there.
Set the variable explicitly for predictable behavior on every platform.

## Install and run

```sh
npm install
npm start
```

For an MCP client, launch Node directly rather than through `npm start`.
Package-manager status messages are written to stdout and would corrupt the
stdio MCP protocol. Use an absolute checkout path and pass `ASEPRITE_PATH`
through the client environment:

```sh
node /absolute/path/to/aseprite-mcp/server.js
```

## Connect Codex

Add the local stdio server with its Aseprite path:

```sh
codex mcp add aseprite-mcp \
  --env ASEPRITE_PATH="/path/to/Aseprite.app/Contents/MacOS/aseprite" \
  -- node /absolute/path/to/aseprite-mcp/server.js
```

Confirm it is registered with `codex mcp list`. Start a new Codex session in
the project, then use the verification flow below. Codex shares MCP
configuration between its CLI and IDE extension.

## Connect Claude Code

From the project where you use Claude Code, add the same stdio server:

```sh
claude mcp add --scope local aseprite-mcp \
  -e ASEPRITE_PATH="/path/to/Aseprite.app/Contents/MacOS/aseprite" \
  -- node /absolute/path/to/aseprite-mcp/server.js
```

Run `claude mcp list`, then open Claude Code and run `/mcp` to confirm that the
server is connected. Use `--scope user` instead of `--scope local` to make it
available to every local Claude Code project.

## Verify a client connection

In either client, confirm the tools listed above are available, then run this chain
with an absolute, writable temporary path:

1. `create_sprite` with `width: 16`, `height: 16`, and
   `output_path: "/tmp/aseprite-mcp-example.aseprite"`.
2. `draw_pixels` with that path and, for example,
   `pixels: [{"x": 7, "y": 3, "color": "#FF2A2A"}]`.
3. `inspect_sprite` with that path; verify the returned JSON includes the
   dimensions and the red pixel.
4. `export_png` with `input_path: "/tmp/aseprite-mcp-example.aseprite"` and
   `output_path: "/tmp/aseprite-mcp-example.png"`.

Or, as plain prompts:

```text
Create a 16 by 16 Aseprite sprite at /tmp/aseprite-mcp-example.aseprite.
Draw a red pixel at x=7, y=3 in /tmp/aseprite-mcp-example.aseprite, then inspect it and show the metadata.
```

`export_png` reads only an existing regular `.aseprite` file and writes a new
PNG using Aseprite batch mode. Both paths must be absolute. The output path
must end in `.png`, its parent directory must be writable, and it must not
already exist: the tool deliberately refuses to overwrite files. Its result
includes the exported path and byte size.

To organize generated artwork without flattening it onto a single layer, use
absolute sprite paths with the layer tools. Names are exact and must be unique;
an operation fails rather than guessing if its target is missing or ambiguous.

```text
Create a layer named Outline in /tmp/aseprite-mcp-example.aseprite.
Create a layer named Base in /tmp/aseprite-mcp-example.aseprite.
Create a layer named Shading in /tmp/aseprite-mcp-example.aseprite.
Rename Shading to Highlights, hide Highlights, then inspect the sprite.
```

The corresponding tool arguments are:

```json
{"input_path":"/tmp/aseprite-mcp-example.aseprite","layer_name":"Outline"}
```

```json
{"input_path":"/tmp/aseprite-mcp-example.aseprite","layer_name":"Shading","new_name":"Highlights"}
```

```json
{"input_path":"/tmp/aseprite-mcp-example.aseprite","layer_name":"Highlights","visible":false}
```

Compact drawing primitives accept only integer pixel coordinates and
`#RRGGBB` or `#RRGGBBAA` colors. Each call is limited to 4,096 affected
pixels and rejects coordinates outside the sprite. `layer_name` is optional:
when omitted, the tool uses the first image layer in the sprite's layer-tree
order; when supplied,
it targets that image layer by unique name or slash-separated path, or creates
a root layer when an unmatched bare name is given. An unmatched path such as
`Hair/hair_404` is rejected instead of creating a layer.
`erase_pixels` rejects background-layer targets because background layers
cannot represent transparent pixels.

For example, `draw_rectangle` and `draw_line`:

```json
{"input_path":"/tmp/aseprite-mcp-example.aseprite","x":2,"y":2,"width":8,"height":6,"color":"#FF2A2A","layer_name":"Artwork"}
```

```json
{"input_path":"/tmp/aseprite-mcp-example.aseprite","x1":0,"y1":0,"x2":15,"y2":15,"color":"#FFFFFF","layer_name":"Artwork"}
```

### Organize layers into groups

Modular character files can group variants by component instead of keeping a
flat layer list. Create groups with `create_group` and place layers in them
with `create_layer`'s optional `parent_group`:

```json
{"input_path":"/tmp/character.aseprite","group_name":"Hair"}
```

```json
{"input_path":"/tmp/character.aseprite","layer_name":"hair_001","parent_group":"Hair"}
```

- `move_layer` reparents an existing layer or group without redrawing it:
  `{"input_path":"/tmp/character.aseprite","layer_name":"hair_002","parent_group":"Hair"}`.
  Omit `parent_group` to move it to the root. The layer lands on top of the
  target's children and keeps its cels, visibility, opacity, and blend mode.
  A layer already in the target stays where it is, and the file is left unchanged.
  A group cannot move into itself or its descendants.
- `parent_group` selects an existing group by unique name or slash-separated
  path such as `Character/Hair`; `create_group` accepts it too, for nesting.
  A missing parent, or a parent that is not a group, is rejected.
- Names must be unique among siblings only, so `Hair/variant_001` and
  `Face/variant_001` can coexist.
- Because `/` separates path segments, `create_layer`, `create_group`, and
  `rename_layer` reject new names containing `/`. Selectors and `parent_group`
  still accept `/` as a path. If a file edited elsewhere already has a name
  containing `/` that collides with a path, targeting it fails as ambiguous.
- Every tool that takes `layer_name` accepts either a unique bare name or a
  slash-separated path. A bare name that matches more than one layer is
  rejected as ambiguous and the sprite is left unchanged; use the path.
- `inspect_sprite` reports each layer's `type` (`image` or `group`), `path`,
  and `parent` (the parent group's path, or `null` at the root), and each
  pixel's `layerPath`.

### Export modular layers and groups

Keep modular parts, such as portrait customization pieces, in one aligned
`.aseprite` source and export each part with `export_layer`:

```json
{"input_path":"/tmp/portrait_parts.aseprite","layer_name":"hair_front/hair_01","output_path":"/tmp/hair_front_01.png"}
```

- Every export keeps the sprite's full width and height, and each pixel stays
  at its source coordinates. Exported parts stack directly at `(0, 0)`.
- `layer_name` is either a layer's exact name, when that name is unique, or its
  slash-separated path from the root. With `hair_back/hair_01` and
  `hair_front/hair_01` in the same file, the bare name `hair_01` fails as
  ambiguous and the path selects one.
- The target and its parent groups are rendered even when hidden, so hidden
  alternates such as `eyes/eyes_02` can be exported. Every other layer is
  excluded.
- A group target is composited from its own children, respecting their
  visibility, order, opacity, and blend modes.
- The PNG is RGBA. Indexed sprites are rendered through their palette, and the
  transparent palette index becomes alpha.
- `frame_index` is optional and defaults to frame zero.
- The source sprite is never saved; visibility changes exist only during the
  export.
- Output paths follow the `export_png` rules: absolute, ending in `.png`, in a
  writable directory, and not already existing. A missing target, ambiguous
  target or frame out of range fails without creating the output.
- The result includes `layer_path`, the full path of the layer that was
  exported.

To export many parts at once, use `export_layers` with an existing output
directory:

```json
{"input_path":"/tmp/portrait_parts.aseprite","output_dir":"/tmp/parts","layers":["eyes_01","eyes/eyes_02","hair_back/hair_01"]}
```

- Each entry follows the `export_layer` rules above and is written to
  `output_dir` as `<entry>.png`, with `/` and `\` replaced by `__`: the example writes
  `eyes_01.png`, `eyes__eyes_02.png`, and `hair_back__hair_01.png`.
- Entries must be unique, at most 256, and must not map to the same file name,
  compared case-insensitively.
- Every entry is resolved and every output path is checked before any file is
  written, so a missing or ambiguous layer or an existing file fails the whole
  call without writing anything.
- The result lists each export's `layer_name`, `layer_path`, `output_path`,
  and `bytes`.

To preview one assembled look, use `export_composite`:

```json
{"input_path":"/tmp/portrait_parts.aseprite","output_path":"/tmp/look.png","layers":["base","eyes/eyes_02","hair_front"]}
```

- Only the listed layers render, along with their parent groups. Hidden layers
  render when listed, and visible layers that are not listed are excluded.
  A listed group respects its children's visibility.
- Layers stack in the sprite's own order, not the order listed, with their
  opacity and blend modes.
- Visibility changes are never saved, so the source keeps its state and needs
  no restore step afterward.
- The result includes `layer_paths`, the full path of each listed layer.

Both tools accept an optional `frame_index`, which defaults to frame zero. They
never replace an existing PNG unless `overwrite` is `true`, and even then they
only replace regular files, never symbolic links or directories. `export_png`
and `export_layer` never overwrite.

### Work with animation frames

Frames are addressed by a zero-based `frame_index`. `draw_pixels`,
`draw_rectangle`, `draw_line`, `erase_pixels`, `fill_region`, and
`inspect_sprite` accept an optional `frame_index`; omitting it targets frame
zero, so existing calls behave as before. Negative, fractional, or out-of-range
indices are rejected before the sprite is saved.

`create_frame` always appends a frame and returns its `frame_index` and the new
`frame_count`. Omitting `source_frame` appends an empty frame. Supplying
`source_frame` copies that frame's image cels, positions, opacity, and duration
into new, unlinked cels, so later edits to the copy never change the source.

```json
{"input_path":"/tmp/aseprite-mcp-example.aseprite","source_frame":0}
```

```json
{"input_path":"/tmp/aseprite-mcp-example.aseprite","frame_index":1,"pixels":[{"x":7,"y":4,"color":"#FF2A2A"}]}
```

`set_frame_duration` changes the duration of exactly one frame. `duration_ms`
must be a whole number from 1 to 65535 (the range the `.aseprite` format can
store); other frames, pixels, and tags are left unchanged. New frames default to
100 ms.

```json
{"input_path":"/tmp/aseprite-mcp-example.aseprite","frame_index":1,"duration_ms":250}
```

`create_tag` names an inclusive, zero-based frame range. `direction` is
`forward` (default), `reverse`, `pingpong`, or `pingpong_reverse`, the same
strings Aseprite writes in its sprite-sheet JSON. `from_frame` must not exceed
`to_frame`, and `to_frame` must exist in the sprite. Tag names follow the same
rules as layer names. A name that already exists is rejected rather than
replaced. Tags may overlap.

```json
{"input_path":"/tmp/aseprite-mcp-example.aseprite","name":"walk","from_frame":4,"to_frame":11,"direction":"pingpong"}
```

Run the composite audit below on every frame you edit by passing its
`frame_index` to `inspect_sprite` and `preview_sprite`.

Use `export_spritesheet` to export the complete timeline as a packed PNG atlas
with Aseprite's `json-array` metadata. The JSON uses the same base filename as
the atlas and records each frame's rectangle and duration in milliseconds,
plus the named animation ranges and directions. Both paths must be available
and the output directory must already exist. The source sprite is read-only.

```json
{"input_path":"/tmp/character.aseprite","output_path":"/tmp/character-sheet.png"}
```

This produces `character-sheet.png` and `character-sheet.json`.

`inspect_sprite` reports `frameCount`, the `inspectedFrame`, a `frames` list
with every frame's `durationMs`, and a `tags` list ordered by start frame (as
Aseprite stores them). Each entry in `layers` includes `hasCel`, which says
whether that layer has a cel on the inspected frame. Only the inspected frame's
pixels and composite are returned.

```json
"frames": [{"index":0,"durationMs":100},{"index":1,"durationMs":250}],
"tags": [{"name":"idle","fromFrame":0,"toFrame":3,"direction":"forward"}]
```

### Inspect and revise a sprite palette

`inspect_sprite` also returns `colors`: the visible composited colors of
the inspected frame (frame zero by default) in stable top-to-bottom, left-to-right first-use order, with their
visible pixel counts. It is read-only and does not modify the sprite.

```json
"colors": [
  {"color":"#D6245AFF","pixel_count":42},
  {"color":"#FF8AB5FF","pixel_count":6}
]
```

Use `replace_color` to replace exact RGB or RGBA values. It returns the number
of source pixels changed. Omitting `layer_name` replaces across every
frame-zero image layer; supplying it requires one exact image-layer match.
This first version supports RGB sprites only and ignores fully transparent
pixels as non-palette entries.

```json
{"input_path":"/tmp/aseprite-mcp-example.aseprite","from_color":"#D6245A","to_color":"#7B1E3A"}
```

```json
{"input_path":"/tmp/aseprite-mcp-example.aseprite","from_color":"#FF8AB5","to_color":"#FFE1EC","layer_name":"Highlights"}
```

### Read a composited sprite grid

`inspect_sprite` still returns the existing per-layer pixel list, and now also
returns a compact `composite_grid` for the inspected frame when both dimensions are at
most 64 pixels. Each grid row runs left to right; `.` means transparent, while
each other one-character symbol is a visible composite color named in
`composite_grid_legend`. Symbols are assigned in stable top-to-bottom,
left-to-right first-use order for each inspection result.

For example, an agent can spot a broken silhouette without reconstructing it
from coordinate lists:

```json
{
  "composite_grid": [".AA.", "A..A", ".AA."],
  "composite_grid_legend": { "A": "#D6245AFF" },
  "composite_grid_omitted": false
}
```

The `.` cells at the middle row show the gap immediately. The legend lets the
agent distinguish colors even when a grid contains multiple symbols. For
sprites larger than 64×64, `composite_grid` is `null`,
`composite_grid_legend` is empty, and `composite_grid_omitted` is `true`; all
existing inspection metadata and per-layer pixel data remain available.

### Required composite audit for sprite artwork

For every sprite created or edited with this project, the composited image
of each edited frame is the source of truth for visual review. Before an asset is
considered ready, inspect `composite_grid` and its legend for a continuous
silhouette, unintended transparent gaps, detached pixels, and incorrect
overdraw. Then call `preview_sprite` to review an inline, magnified
nearest-neighbor PNG for readability, palette hierarchy, and transparency.
If the grid is omitted, use the preview as the composite evidence.

```json
{"input_path":"/tmp/character.aseprite","frame_index":0,"scale":8}
```

`preview_sprite` defaults to frame zero and 4× zoom. Use an integer `scale`
from 1 to 16. If a large preview exceeds 8,000 pixels per side, 4,194,304
pixels in total, or 3,750,000 bytes of PNG data, retry with a smaller scale. For file delivery, use `export_png` for frame zero
or `export_spritesheet` for the complete animation.

If either review reveals an issue, correct the sprite and repeat both
composite checks. Per-layer inspection remains useful for diagnosis but does
not replace this audit.

The [sprite-composite-review skill](.agents/skills/sprite-composite-review/SKILL.md)
packages this workflow for reuse in other projects that connect to the MCP.

## End-to-end pixel-art heart example

This is a complete MCP-only acceptance flow. It creates a 16×16 heart with
separate `Outline`, `Base`, and `Shading` layers, uses four colors, inspects
the result, applies a correction, exports PNG, and opens the export for visual
review. Do not open or edit the sprite manually in Aseprite during this flow.

Give your MCP client this prompt:

```text
Using the Aseprite MCP only, create a 16×16 pixel-art heart with separate `Outline`, `Base`, and `Shading` layers. Use 3–5 colors. Inspect the sprite after drawing, make at least one correction based on the inspection, then export it to PNG. Do not manually edit the sprite in Aseprite. Report the exact MCP tool sequence you used and the final output paths.
```

For a repeatable run, use these paths (delete either first if it already
exists):

```text
/tmp/aseprite-mcp-heart.aseprite
/tmp/aseprite-mcp-heart.png
```

Use this exact MCP tool sequence:

1. `create_sprite` — `{ "width": 16, "height": 16, "output_path": "/tmp/aseprite-mcp-heart.aseprite" }`
2. `create_layer` three times — one call each for `Outline`, `Base`, and
   `Shading`, all with `input_path: "/tmp/aseprite-mcp-heart.aseprite"`.
3. `draw_pixels` on `Outline` with `#5C1234` for the heart perimeter:
   `(4,2) (5,2) (6,2) (9,2) (10,2) (11,2) (3,3) (7,3) (8,3) (12,3) (2,4)
   (13,4) (2,5) (13,5) (3,7) (12,7) (4,9) (11,9) (5,11) (10,11) (6,12)
   (9,12) (7,13) (8,13)`.
4. `draw_pixels` on `Base` with `#D6245A` for these filled rows:
   `y=3, x=4..6 and x=9..11`; `y=4..5, x=3..12`; `y=6, x=4..11`;
   `y=7..8, x=5..10`; `y=9..10, x=6..9`; `y=11..12, x=7..8`.
5. `draw_pixels` on `Shading` with `#A50F3D` at `(10,6) (9,7) (8,8)
   (8,9) (8,10)`.
6. `inspect_sprite` — review the composited grid first, then confirm the
   16×16 dimensions, all three named layers, and the initial three colors.
   The composite reveals transparent gaps where the lower outline contracts
   ahead of the base: `(3,6) (12,6) (4,7) (11,7)
   (4,8) (11,8) (5,9) (10,9) (5,10) (10,10) (6,11) (9,11)`.
7. `draw_pixels` on `Outline` with `#5C1234` at `(3,6) (12,6) (4,8)
   (11,8) (5,10) (10,10)`, then `draw_pixels` on `Base` with `#D6245A` at
   `(4,7) (11,7) (5,9) (10,9) (6,11) (9,11)`. These two calls correct the
   silhouette and restore its continuous dark outline.
8. Optionally, `draw_pixels` on `Shading` with `#FF8AB5` at `(5,4)` for a
   highlight; this is polish, not the required correction.
9. `inspect_sprite` again — confirm from the composite that all lower-side
   gap coordinates contain a pixel and the outline is continuous; then
   confirm the four-color palette is
   `#5C1234`, `#D6245A`, `#A50F3D`, and `#FF8AB5`.
10. `export_png` — `{ "input_path": "/tmp/aseprite-mcp-heart.aseprite", "output_path": "/tmp/aseprite-mcp-heart.png" }`.
11. Open a magnified nearest-neighbor composite preview in the client or an
    image viewer and review it visually. The final output paths are
    `/tmp/aseprite-mcp-heart.aseprite` and `/tmp/aseprite-mcp-heart.png`.

The Aseprite-backed integration suite contains the same workflow and verifies
the layers, four colors, correction, and PNG signature automatically.

## Tests

Run the linter and the portable validation tests with:

```sh
npm run lint
npm test
```

CI runs both on every pull request and push to `main`.

Run the Aseprite-backed integration flow separately after setting
`ASEPRITE_PATH`:

```sh
npm run test:integration
```

The integration suite creates its sprite fixture in the system temporary
directory and removes it afterwards. Keeping it separate means `npm test`
remains portable even when a local `.env` has an unavailable Aseprite binary.

## Troubleshooting

- **The server does not start:** run the direct `node` command above from a
  terminal and confirm that `ASEPRITE_PATH` is executable.
- **A client reports a protocol or tool-discovery error:** ensure its command
  is `node /absolute/path/to/aseprite-mcp/server.js`, not `npm start`, and
  restart the client after configuration changes.
- **A tool says Aseprite is unavailable:** set `ASEPRITE_PATH` in the MCP
  client configuration, not only in an interactive shell. The macOS path
  detection is a fallback, not the recommended configuration.
- **Aseprite integration tests are skipped:** set `ASEPRITE_PATH` in `.env` or
  the environment before `npm run test:integration`.

## Limitations

This is an early prototype. It supports only the tools above, accepts
only absolute `.aseprite` paths, does not execute caller-provided Lua, and does
not control an already-open Aseprite GUI session. Inspection covers one frame
per call, visible image layers, and at most 4,096 non-transparent pixels.

## License

[MIT](LICENSE)
