-- Fixed frame-creation script called by the MCP bridge. It accepts only validated CLI script params.
local input_path = app.params.input_path
local source_frame = app.params.source_frame

if not input_path or input_path == "" then error("input_path is required") end

local sprite = app.open(input_path)
if not sprite then error("could not open input_path") end

local source = nil
if source_frame and source_frame ~= "" then
  local source_index = tonumber(source_frame)
  if not source_index or source_index < 0 or source_index % 1 ~= 0 then error("source_frame must be a non-negative integer") end
  if source_index >= #sprite.frames then
    error("source_frame out of range: " .. source_index .. " (sprite has " .. #sprite.frames .. " frames)")
  end
  source = sprite.frames[source_index + 1]
end

local function visit_layers(layers, visitor)
  for _, layer in ipairs(layers) do
    visitor(layer)
    if layer.isGroup then visit_layers(layer.layers, visitor) end
  end
end

local frame = sprite:newEmptyFrame(#sprite.frames + 1)
if source then
  frame.duration = source.duration
  -- Copy images instead of linking cels so edits to the new frame never touch the source frame.
  visit_layers(sprite.layers, function(layer)
    local cel = layer.isImage and layer:cel(source.frameNumber)
    if cel then
      local copy = sprite:newCel(layer, frame.frameNumber, Image(cel.image), cel.position)
      copy.opacity = cel.opacity
    end
  end)
end

local result = (frame.frameNumber - 1) .. "," .. #sprite.frames
sprite:saveAs(input_path)
sprite:close()
print("__ASEPRITE_MCP_CREATE_FRAME__" .. result)
