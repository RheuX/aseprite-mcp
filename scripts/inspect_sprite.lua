-- Fixed read-only script called by the MCP bridge. It accepts only path and limit parameters.
local input_path = app.params.input_path
local max_pixels = tonumber(app.params.max_pixels)

if not input_path or input_path == "" then error("input_path is required") end
if not max_pixels or max_pixels < 1 then error("max_pixels must be a positive number") end

local sprite = app.open(input_path)
if not sprite then error("could not open input_path") end

local function color_mode_name(color_mode)
  if color_mode == ColorMode.RGB then return "RGB" end
  if color_mode == ColorMode.GRAY then return "GRAY" end
  if color_mode == ColorMode.INDEXED then return "INDEXED" end
  return tostring(color_mode)
end

local function layer_type(layer)
  if layer.isImage then return "image" end
  if layer.isGroup then return "group" end
  if layer.isTilemap then return "tilemap" end
  return "unknown"
end

local function is_visible_pixel(layer, image, pixel)
  if image.colorMode == ColorMode.INDEXED and layer.isTransparent then
    return pixel ~= image.spec.transparentColor
  end
  return Color(pixel).alpha > 0
end

local function pixel_color(sprite, image, pixel)
  if image.colorMode == ColorMode.INDEXED then
    return sprite.palettes[1]:getColor(pixel)
  end
  return Color(pixel)
end

local function visit_layers(layers, ancestor_visible, visitor)
  for _, layer in ipairs(layers) do
    local is_visible = ancestor_visible and layer.isVisible
    visitor(layer, is_visible)
    if layer.isGroup then visit_layers(layer.layers, is_visible, visitor) end
  end
end

local layers = {}
visit_layers(sprite.layers, true, function(layer)
  table.insert(layers, {
    name = layer.name,
    type = layer_type(layer),
    visible = layer.isVisible,
  })
end)

local pixels = {}
local pixels_truncated = false
visit_layers(sprite.layers, true, function(layer, is_visible)
  if layer.isImage and is_visible and not pixels_truncated then
    local cel = layer:cel(1)
    if cel then
      local image = cel.image
      for y = 0, image.height - 1 do
        for x = 0, image.width - 1 do
          local pixel = image:getPixel(x, y)
          if is_visible_pixel(layer, image, pixel) then
            local color = pixel_color(sprite, image, pixel)
            if #pixels >= max_pixels then
              pixels_truncated = true
              break
            end
            table.insert(pixels, {
              layer = layer.name,
              x = x + cel.position.x,
              y = y + cel.position.y,
              color = string.format("#%02X%02X%02X%02X", color.red, color.green, color.blue, color.alpha),
            })
          end
        end
        if pixels_truncated then break end
      end
    end
  end
end)

local result = {
  width = sprite.width,
  height = sprite.height,
  colorMode = color_mode_name(sprite.colorMode),
  frameCount = #sprite.frames,
  inspectedFrame = 0,
  layers = layers,
  pixels = pixels,
  pixelLimit = max_pixels,
  pixelsTruncated = pixels_truncated,
  pixelRepresentation = "layer-specific-frame",
}

sprite:close()
print("__ASEPRITE_MCP_INSPECT_JSON__" .. json.encode(result))
