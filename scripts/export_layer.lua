-- Fixed read-only export script called by the MCP bridge. It accepts only validated CLI script params.
-- Visibility changes are made in memory only; the source sprite is closed without saving.
local input_path = app.params.input_path
local layer_name = app.params.layer_name
local output_path = app.params.output_path

if not input_path or input_path == "" then error("input_path is required") end
if not layer_name or layer_name == "" then error("layer_name is required") end
if not output_path or output_path == "" then error("output_path is required") end

local sprite = app.open(input_path)
if not sprite then error("could not open input_path") end
local frame_index = tonumber(app.params.frame_index)
if not frame_index or frame_index < 0 or frame_index % 1 ~= 0 then error("frame_index must be a non-negative integer") end
if frame_index >= #sprite.frames then
  error("frame_index out of range: " .. frame_index .. " (sprite has " .. #sprite.frames .. " frames)")
end

-- A target matches a layer by its exact name or by its full slash-separated path from the root.
local matches = {}
local function visit_layers(layers, parent_path)
  for _, layer in ipairs(layers) do
    local path = parent_path and (parent_path .. "/" .. layer.name) or layer.name
    if layer.name == layer_name or path == layer_name then
      table.insert(matches, { layer = layer, path = path })
    end
    if layer.isGroup then visit_layers(layer.layers, path) end
  end
end
visit_layers(sprite.layers, nil)
if #matches == 0 then error("layer not found: " .. layer_name) end
if #matches > 1 then error("layer target is ambiguous: " .. layer_name) end
local target = matches[1].layer

-- Show the target and its ancestors, hide every sibling along that chain, and leave the
-- target's descendants untouched so a group export respects its children's visibility.
local layer = target
while layer ~= sprite do
  layer.isVisible = true
  for _, sibling in ipairs(layer.parent.layers) do
    if sibling ~= layer then sibling.isVisible = false end
  end
  layer = layer.parent
end

-- Render to RGB at full canvas size so pixel coordinates match the source and indexed
-- transparency resolves to alpha instead of a palette index.
local image = Image(ImageSpec{ width = sprite.width, height = sprite.height, colorMode = ColorMode.RGB })
image:clear()
image:drawSprite(sprite, frame_index + 1)
sprite:close()
image:saveAs(output_path)
print("__ASEPRITE_MCP_EXPORT_LAYER__" .. matches[1].path)
