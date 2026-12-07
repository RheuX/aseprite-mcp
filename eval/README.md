# Review-loop evaluation

Measures whether the composite review in `AGENTS.md` reduces sprite defects,
and what it costs.

## Pieces

- `score_sprite.js` scores a sprite's composite: separate pieces
  (`components`), `stray_pixels`, enclosed `holes`, and `outline_gaps`.
- `prompts.json` lists 20 prompts for single, outlined sprites of 16-32 px,
  the kind where all four scores apply.
- `run_ab.js` runs a headless Claude Code agent for each prompt, condition and
  repeat. The agent has only this repo's Aseprite tools, and no user settings,
  plugins or hooks. It then scores the saved sprite.
  - `review`: `AGENTS.md` is appended to the system prompt and
    `inspect_sprite` returns `composite_warnings`.
  - `none`: no review policy, and `ASEPRITE_MCP_DISABLE_WARNINGS=1` empties
    `composite_warnings`.
- `summarize.js` prints per-prompt averages and the review-minus-none
  differences.

## Running it

The `claude` CLI must be signed in (`claude auth status`).

```bash
node --env-file-if-exists=.env eval/run_ab.js --limit 1 --repeats 1
```

```bash
node --env-file-if-exists=.env eval/run_ab.js --repeats 3
```

```bash
node eval/summarize.js eval/results/<file>.jsonl
```

Options: `--only apple,sword`, `--conditions review,none`, `--model <name>`,
`--budget <usd per run, default 2>`, `--timeout-min <default 15>`,
`--dry-run`. Results are written to `eval/results/` (gitignored), one JSON
line per run, including the temp folder that holds the sprite.

Start with the one-prompt run to see the cost per run before launching the
full 120 runs (20 prompts × 2 conditions × 3 repeats).

## Reading the results

- Absolute counts include intended details such as smoke or a handle opening.
  Compare the review and none versions of the same prompt instead.
- `outline_gaps` only means something for sprites drawn with a single-colour
  outline.
- Sprites over 64 px have no composite grid and get a `score_error`.
