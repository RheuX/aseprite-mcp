# aseprite-mcp

`aseprite-mcp` is an early local MCP server that exposes a small, safe stdio
bridge to Aseprite through bundled Lua scripts. It is client-agnostic: Codex,
Claude Code, and other standards-compliant MCP clients launch the same command
and discover the same tools. It is intended for local development and is not
published to npm.

## Status and supported tools

This prototype currently provides:

- `create_sprite` — create a new RGB `.aseprite` file.
- `draw_pixels` — draw validated hex-color pixels into an existing sprite.
- `draw_rectangle` — draw a filled rectangle with one compact call.
- `draw_line` — draw a Bresenham line with one compact call.
- `erase_pixels` — deterministically make selected pixels transparent.
- `fill_region` — flood-fill one bounded connected region.
- `inspect_sprite` — read frame-zero metadata and visible per-layer pixels.
- `create_layer` — add a named image layer to an existing sprite.
- `rename_layer` — rename one exactly matched layer.
- `delete_layer` — delete one exactly matched layer.
- `set_layer_visibility` — show or hide one exactly matched layer.
- `export_png` — export an existing sprite to a new PNG file.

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
Aseprite in `/Applications` and `~/Applications` on macOS. Set the variable
explicitly for predictable behavior on every platform.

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

In either client, confirm all twelve tools are available, then run this chain
with an absolute, writable temporary path:

1. `create_sprite` with `width: 16`, `height: 16`, and
   `output_path: "/tmp/aseprite-mcp-example.aseprite"`.
2. `draw_pixels` with that path and, for example,
   `pixels: [{"x": 7, "y": 3, "color": "#FF2A2A"}]`.
3. `inspect_sprite` with that path; verify the returned JSON includes the
   dimensions and the red pixel.
4. `export_png` with `input_path: "/tmp/aseprite-mcp-example.aseprite"` and
   `output_path: "/tmp/aseprite-mcp-example.png"`.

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
it targets that image layer or creates it when it does not yet exist.
`erase_pixels` rejects background-layer targets because background layers
cannot represent transparent pixels.

### Read a composited sprite grid

`inspect_sprite` still returns the existing per-layer pixel list, and now also
returns a compact `composite_grid` for frame zero when both dimensions are at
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

```json
{"input_path":"/tmp/aseprite-mcp-example.aseprite","x":2,"y":2,"width":8,"height":6,"color":"#FF2A2A","layer_name":"Artwork"}
```

```json
{"input_path":"/tmp/aseprite-mcp-example.aseprite","x1":0,"y1":0,"x2":15,"y2":15,"color":"#FFFFFF","layer_name":"Artwork"}
```

The following prompts are convenient manual checks:

```text
Create a 16 by 16 Aseprite sprite at /tmp/aseprite-mcp-example.aseprite.
Draw a red pixel at x=7, y=3 in /tmp/aseprite-mcp-example.aseprite, then inspect it and show the metadata.
```

| Check | Codex | Claude Code |
| --- | --- | --- |
| Connect and discover all twelve tools | Manual verification required | Manual verification required |
| Invoke each tool | Manual verification required | Manual verification required |
| Chain `create_sprite → draw_pixels → inspect_sprite` | Manual verification required | Manual verification required |

## Tests

Run the portable validation tests with:

```sh
npm test
```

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
not control an already-open Aseprite GUI session. Inspection is limited to
frame zero, visible image layers, and at most 4,096 non-transparent pixels.
