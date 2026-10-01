-- Fixed script called by the MCP bridge. It accepts structured JSON only.
local input_path = app.params.input_path
local layer_name = app.params.layer_name
local pixels_json = app.params.pixels_json

if not input_path or input_path == "" then error("input_path is required") end
if not pixels_json or pixels_json == "" then error("pixels_json is required") end

local pixels = json.decode(pixels_json)
local selector = dofile(app.fs.joinPath(app.fs.filePath(debug.getinfo(1, "S").source:sub(2)), "layer_selector.lua"))
local sprite = app.open(input_path)
if not sprite then error("could not open input_path") end
local frame_index = tonumber(app.params.frame_index)
if not frame_index or frame_index < 0 or frame_index % 1 ~= 0 then error("frame_index must be a non-negative integer") end
if frame_index >= #sprite.frames then
  error("frame_index out of range: " .. frame_index .. " (sprite has " .. #sprite.frames .. " frames)")
end
local frame_number = frame_index + 1

local layer = nil
if layer_name and layer_name ~= "" then
  layer = selector.find(sprite, layer_name)
  if layer and not layer.isImage then error("layer target is not an image: " .. layer_name) end
  if not layer then
    -- Only a bare name auto-creates a root layer; a missing path never creates one.
    if string.find(layer_name, "/", 1, true) then error("layer not found: " .. layer_name) end
    layer = sprite:newLayer()
    layer.name = layer_name
  end
else
  for _, candidate in ipairs(sprite.layers) do
    if candidate.isImage then
      layer = candidate
      break
    end
  end
  if not layer then layer = sprite:newLayer() end
end

local cel = layer:cel(frame_number)
if not cel then
  -- Start from a cleared image so indexed sprites use their transparent index, not index 0.
  local spec = ImageSpec(sprite.spec)
  spec.transparentColor = sprite.transparentColor
  local blank = Image(spec)
  blank:clear()
  cel = sprite:newCel(layer, frame_number, blank)
end
local image = cel.image

for index, pixel in ipairs(pixels) do
  if type(pixel.x) ~= "number" or type(pixel.y) ~= "number" then
    error("pixel " .. index .. " must have numeric x and y")
  end
  if pixel.x < 0 or pixel.x >= sprite.width or pixel.y < 0 or pixel.y >= sprite.height then
    error("pixel " .. index .. " is outside sprite bounds")
  end

  local red, green, blue, alpha = string.match(pixel.color, "^#(%x%x)(%x%x)(%x%x)(%x%x)$")
  if not red then
    red, green, blue = string.match(pixel.color, "^#(%x%x)(%x%x)(%x%x)$")
    alpha = "FF"
  end
  if not red then error("pixel " .. index .. " has an invalid color") end
  image:drawPixel(
    pixel.x - cel.position.x,
    pixel.y - cel.position.y,
    Color{ r=tonumber(red, 16), g=tonumber(green, 16), b=tonumber(blue, 16), a=tonumber(alpha, 16) })
end

sprite:saveAs(input_path)
sprite:close()
print("Drew " .. #pixels .. " pixels: " .. input_path)
