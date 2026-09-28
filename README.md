# aseprite-mcp

`aseprite-mcp` is an early local MCP prototype that exposes a small, safe
stdio bridge to Aseprite through bundled Lua scripts. It is intended for local
development and is not published to npm.

## Status and supported tools

This prototype currently provides:

- `create_sprite` — create a new RGB `.aseprite` file.
- `draw_pixels` — draw validated hex-color pixels into an existing sprite.
- `inspect_sprite` — read frame-zero metadata and visible per-layer pixels.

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
`npm start` and `npm test` scripts; no `dotenv` dependency is used. You may
also set the variable directly in the process environment:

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

To configure an MCP-compatible client, point its stdio command at the checked
out server file:

```json
{
  "command": "node",
  "args": ["/absolute/path/to/aseprite-mcp/server.js"]
}
```

## Tests

Run the portable validation tests with:

```sh
npm test
```

When `.env` or the process environment supplies `ASEPRITE_PATH`, the Aseprite
integration test runs. The test suite creates its sprite fixture in the system
temporary directory and removes it afterwards.

## Limitations

This is an early prototype. It supports only the three tools above, accepts
only absolute `.aseprite` paths, does not execute caller-provided Lua, and does
not control an already-open Aseprite GUI session. Inspection is limited to
frame zero, visible image layers, and at most 4,096 non-transparent pixels.
