---
name: sprite-composite-review
description: Review new, edited, or existing Aseprite artwork through the Aseprite MCP. Use for composite checks on pixel-art sprites, animation frames, and large sprites whose inspection grid is omitted.
---

# Review the sprite composite

1. Call `inspect_sprite` on the absolute `.aseprite` path. Review frame zero and each edited animation frame by passing its zero-based `frame_index`. Use the `composite_grid` with its `composite_grid_legend` to locate visible pixels and transparency.
2. Call `preview_sprite` for the same frame. Start at 4× for small sprites and lower the integer scale for large sprites. If `composite_grid_omitted` is true, use the preview as the required composite evidence. If inline images are unavailable, export and open the composite instead. `export_png` supports frame zero, and `export_spritesheet` provides frame rectangles for a timeline. Use nearest-neighbor scaling for visual review.
3. Check silhouette and intended connected shapes, transparent gaps, stray pixels, broken outline segments, missing fills, and visible overdraw. Judge palette hierarchy and readability at native size and magnified. Layer data can help locate a problem. Base the verdict on the visible composite.
4. When authorized to fix an issue, edit the affected layer and frame, then repeat the composite checks on the saved version. If a frame cannot be audited, report what evidence was unavailable. State that the final sprite passed a composite audit only after checking the delivered version.
