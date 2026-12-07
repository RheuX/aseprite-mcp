# Sprite Review Policy

For every request that creates or modifies an Aseprite sprite, treat the **composited frame-zero result** as the authoritative artifact for visual QA.

Do not approve a sprite based only on layer contents, draw operations, or file metadata.

## Required Review

Before reporting an asset as ready:

1. Run `inspect_sprite` and review:
   - `composite_grid`
   - `composite_grid_legend`
   - `composite_warnings` (resolve each one: correct it, or confirm it is intended)

2. Verify from the composite that the visible result has:
   - a continuous intended silhouette,
   - no unintended transparent gaps,
   - no detached or stray pixels,
   - no broken outline segments,
   - no incorrect visible overdraw,
   - no missing fills.

3. When possible, export or render a magnified nearest-neighbor preview of the composite and inspect it visually.

   Check:
   - silhouette,
   - readability,
   - palette hierarchy,
   - transparency,
   - overall appearance at the asset's intended scale.

4. If either the composite-grid review or the visual preview reveals a defect:
   - correct the sprite,
   - run `inspect_sprite` again,
   - repeat the composite review,
   - repeat the visual review when applicable.

5. Do not report the sprite as complete until the latest version passes the composite audit.

## Large Sprites

If `composite_grid_omitted` is `true`, do not claim that composite QA is complete based on layer inspection alone.

Use an exported or rendered visual preview of the composited result as the required QA artifact instead.

## Layer Inspection

Layer-level inspection may be used to diagnose problems, understand structure, or determine where an edit should be made.

Layer-level inspection does **not** replace composite-level review.

## Final Handoff

When the asset is ready, explicitly state that the final sprite passed a **composite audit**.