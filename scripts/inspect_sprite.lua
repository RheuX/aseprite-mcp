-- Fixed read-only script called by the MCP bridge. It accepts only path and limit parameters.
local input_path = app.params.input_path
local max_pixels = tonumber(app.params.max_pixels)
local max_composite_grid_dimension = 64
local grid_symbols = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!#$%&*+-/:;<=>?@^_~"

if not input_path or input_path == "" then error("input_path is required") end
if not max_pixels or max_pixels < 1 then error("max_pixels must be a positive number") end

local sprite = app.open(input_path)
if not sprite then error("could not open input_path") end
local frame_index = tonumber(app.params.frame_index)
if not frame_index or frame_index < 0 or frame_index % 1 ~= 0 then error("frame_index must be a non-negative integer") end
if frame_index >= #sprite.frames then
  error("frame_index out of range: " .. frame_index .. " (sprite has " .. #sprite.frames .. " frames)")
end
local frame_number = frame_index + 1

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

local function color_string(color)
  return string.format("#%02X%02X%02X%02X", color.red, color.green, color.blue, color.alpha)
end

local function grid_symbol(index)
  if index <= #grid_symbols then return string.sub(grid_symbols, index, index) end
  return utf8.char(0xE000 + index - #grid_symbols - 1)
end

local function rgba_color(pixel)
  local pc = app.pixelColor
  return Color{ r = pc.rgbaR(pixel), g = pc.rgbaG(pixel), b = pc.rgbaB(pixel), a = pc.rgbaA(pixel) }
end

local function composite_image(sprite)
  -- Render to RGB so alpha is authoritative; an indexed composite cannot distinguish transparency
  -- from opaque background pixels that use the transparent palette index.
  local image = Image(ImageSpec{ width = sprite.width, height = sprite.height, colorMode = ColorMode.RGB })
  image:clear()
  image:drawSprite(sprite, frame_number)
  return image
end

local function composite_grid(sprite)
  if sprite.width > max_composite_grid_dimension or sprite.height > max_composite_grid_dimension then
    return nil, {}, true
  end

  local image = composite_image(sprite)
  local rows = {}
  local symbols_by_color = {}
  local legend = {}
  local next_symbol_index = 1

  for y = 0, sprite.height - 1 do
    local row = {}
    for x = 0, sprite.width - 1 do
      local pixel = image:getPixel(x, y)
      if app.pixelColor.rgbaA(pixel) > 0 then
        local color_key = color_string(rgba_color(pixel))
        local symbol = symbols_by_color[color_key]
        if not symbol then
          symbol = grid_symbol(next_symbol_index)
          next_symbol_index = next_symbol_index + 1
          symbols_by_color[color_key] = symbol
          legend[symbol] = color_key
        end
        table.insert(row, symbol)
      else
        table.insert(row, ".")
      end
    end
    rows[y + 1] = table.concat(row)
  end

  return rows, legend, false
end

local function color_summary(sprite)
  local image = composite_image(sprite)
  local counts = {}
  local colors = {}
  for y = 0, sprite.height - 1 do
    for x = 0, sprite.width - 1 do
      local pixel = image:getPixel(x, y)
      if app.pixelColor.rgbaA(pixel) > 0 then
        local color_key = color_string(rgba_color(pixel))
        if not counts[color_key] then table.insert(colors, color_key) end
        counts[color_key] = (counts[color_key] or 0) + 1
      end
    end
  end
  local result = {}
  for _, color_key in ipairs(colors) do
    table.insert(result, { color = color_key, pixel_count = counts[color_key] })
  end
  return result
end

-- Paths are slash-separated from the root, so same-named layers in different groups stay distinct.
local function visit_layers(layers, parent_path, ancestor_visible, visitor)
  for _, layer in ipairs(layers) do
    local path = parent_path and (parent_path .. "/" .. layer.name) or layer.name
    local is_visible = ancestor_visible and layer.isVisible
    visitor(layer, path, parent_path, is_visible)
    if layer.isGroup then visit_layers(layer.layers, path, is_visible, visitor) end
  end
end

local layers = {}
visit_layers(sprite.layers, nil, true, function(layer, path, parent_path)
  table.insert(layers, {
    name = layer.name,
    path = path,
    -- json.encode drops nil fields; the server reports a missing parent as null for root layers.
    parent = parent_path,
    type = layer_type(layer),
    visible = layer.isVisible,
    hasCel = layer.isImage and layer:cel(frame_number) ~= nil,
  })
end)

local frames = {}
for _, frame in ipairs(sprite.frames) do
  table.insert(frames, {
    index = frame.frameNumber - 1,
    durationMs = math.floor(frame.duration * 1000 + 0.5),
  })
end

local function tag_direction(ani_dir)
  if ani_dir == AniDir.FORWARD then return "forward" end
  if ani_dir == AniDir.REVERSE then return "reverse" end
  if ani_dir == AniDir.PING_PONG then return "pingpong" end
  if ani_dir == AniDir.PING_PONG_REVERSE then return "pingpong_reverse" end
  return tostring(ani_dir)
end

local tags = {}
for _, tag in ipairs(sprite.tags) do
  table.insert(tags, {
    name = tag.name,
    fromFrame = tag.fromFrame.frameNumber - 1,
    toFrame = tag.toFrame.frameNumber - 1,
    direction = tag_direction(tag.aniDir),
  })
end

local pixels = {}
local pixels_truncated = false
visit_layers(sprite.layers, nil, true, function(layer, path, _, is_visible)
  if layer.isImage and is_visible and not pixels_truncated then
    local cel = layer:cel(frame_number)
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
              layerPath = path,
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

local grid, grid_legend, grid_omitted = composite_grid(sprite)

local result = {
  width = sprite.width,
  height = sprite.height,
  colorMode = color_mode_name(sprite.colorMode),
  frameCount = #sprite.frames,
  inspectedFrame = frame_index,
  frames = frames,
  tags = tags,
  layers = layers,
  pixels = pixels,
  pixelLimit = max_pixels,
  pixelsTruncated = pixels_truncated,
  pixelRepresentation = "layer-specific-frame",
  composite_grid = grid,
  composite_grid_legend = grid_legend,
  composite_grid_omitted = grid_omitted,
  colors = color_summary(sprite),
}

sprite:close()
print("__ASEPRITE_MCP_INSPECT_JSON__" .. json.encode(result))
