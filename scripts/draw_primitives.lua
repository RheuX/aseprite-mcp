-- Fixed script called by the MCP bridge. It accepts only validated structured parameters.
local input_path = app.params.input_path
local operation = app.params.operation
local layer_name = app.params.layer_name
local params_json = app.params.params_json
local max_pixels = 4096

if not input_path or input_path == "" then error("input_path is required") end
if not params_json or params_json == "" then error("params_json is required") end

local params = json.decode(params_json)
local sprite = app.open(input_path)
if not sprite then error("could not open input_path") end
local frame_index = tonumber(app.params.frame_index)
if not frame_index or frame_index < 0 or frame_index % 1 ~= 0 then error("frame_index must be a non-negative integer") end
if frame_index >= #sprite.frames then
  error("frame_index out of range: " .. frame_index .. " (sprite has " .. #sprite.frames .. " frames)")
end
local frame_number = frame_index + 1

local function visit_layers(layers, visitor)
  for _, candidate in ipairs(layers) do
    visitor(candidate)
    if candidate.isGroup then visit_layers(candidate.layers, visitor) end
  end
end

local function matching_layers(name)
  local matches = {}
  visit_layers(sprite.layers, function(candidate)
    if candidate.name == name then table.insert(matches, candidate) end
  end)
  return matches
end

local layer = nil
if layer_name and layer_name ~= "" then
  local matches = matching_layers(layer_name)
  if #matches > 1 then error("layer target is ambiguous: " .. layer_name) end
  if #matches == 1 then
    if not matches[1].isImage then error("layer target is not an image: " .. layer_name) end
    layer = matches[1]
  end
  if not layer then
    layer = sprite:newLayer()
    layer.name = layer_name
  end
else
  visit_layers(sprite.layers, function(candidate)
    if not layer and candidate.isImage then layer = candidate end
  end)
  if not layer then layer = sprite:newLayer() end
end

if operation == "erase" and layer.isBackground then
  error("cannot erase pixels from a background layer")
end

local function blank_image(width, height)
  local spec = ImageSpec(sprite.spec)
  spec.width = width
  spec.height = height
  spec.transparentColor = sprite.transparentColor
  local image = Image(spec)
  image:clear()
  return image
end

local cel = layer:cel(frame_number)
if not cel then cel = sprite:newCel(layer, frame_number, blank_image(sprite.width, sprite.height)) end
local source_image = cel.image

local image_origin_x = math.min(0, cel.position.x)
local image_origin_y = math.min(0, cel.position.y)
local image_right = math.max(sprite.width, cel.position.x + source_image.width)
local image_bottom = math.max(sprite.height, cel.position.y + source_image.height)
local image = blank_image(image_right - image_origin_x, image_bottom - image_origin_y)

for y = 0, source_image.height - 1 do
  for x = 0, source_image.width - 1 do
    image:drawPixel(x + cel.position.x - image_origin_x, y + cel.position.y - image_origin_y, source_image:getPixel(x, y))
  end
end

local function commit_image()
  local min_x, min_y, max_x, max_y = nil, nil, nil, nil
  for y = 0, image.height - 1 do
    for x = 0, image.width - 1 do
      if Color(image:getPixel(x, y)).alpha > 0 then
        min_x = min_x and math.min(min_x, x) or x
        min_y = min_y and math.min(min_y, y) or y
        max_x = max_x and math.max(max_x, x) or x
        max_y = max_y and math.max(max_y, y) or y
      end
    end
  end
  if not min_x then
    cel.image = blank_image(1, 1)
    cel.position = Point(0, 0)
    return
  end

  local committed = blank_image(max_x - min_x + 1, max_y - min_y + 1)
  for y = min_y, max_y do
    for x = min_x, max_x do
      committed:drawPixel(x - min_x, y - min_y, image:getPixel(x, y))
    end
  end
  cel.image = committed
  cel.position = Point(image_origin_x + min_x, image_origin_y + min_y)
end

local function sprite_bounds(x, y)
  if x < 0 or x >= sprite.width or y < 0 or y >= sprite.height then
    error("pixel is outside sprite bounds")
  end
end

local function image_coordinates(x, y)
  sprite_bounds(x, y)
  return x - image_origin_x, y - image_origin_y
end

local function parse_color(value)
  local red, green, blue, alpha = string.match(value, "^#(%x%x)(%x%x)(%x%x)(%x%x)$")
  if not red then
    red, green, blue = string.match(value, "^#(%x%x)(%x%x)(%x%x)$")
    alpha = "FF"
  end
  if not red then error("invalid color") end
  return Color{ r=tonumber(red, 16), g=tonumber(green, 16), b=tonumber(blue, 16), a=tonumber(alpha, 16) }
end

local function draw(x, y, color)
  local image_x, image_y = image_coordinates(x, y)
  image:drawPixel(image_x, image_y, color)
end

local function same_color(left, right)
  return left.red == right.red and left.green == right.green and left.blue == right.blue and left.alpha == right.alpha
end

local count = 0
if operation == "rectangle" then
  if params.width * params.height > max_pixels then error("rectangle exceeds pixel limit") end
  image_coordinates(params.x, params.y)
  image_coordinates(params.x + params.width - 1, params.y + params.height - 1)
  local color = parse_color(params.color)
  for y = params.y, params.y + params.height - 1 do
    for x = params.x, params.x + params.width - 1 do
      draw(x, y, color)
      count = count + 1
    end
  end
elseif operation == "line" then
  image_coordinates(params.x1, params.y1)
  image_coordinates(params.x2, params.y2)
  local color = parse_color(params.color)
  local x, y = params.x1, params.y1
  local dx, dy = math.abs(params.x2 - params.x1), math.abs(params.y2 - params.y1)
  local step_x = params.x1 < params.x2 and 1 or -1
  local step_y = params.y1 < params.y2 and 1 or -1
  local err = dx - dy
  while true do
    draw(x, y, color)
    count = count + 1
    if x == params.x2 and y == params.y2 then break end
    local twice_error = 2 * err
    if twice_error > -dy then err = err - dy; x = x + step_x end
    if twice_error < dx then err = err + dx; y = y + step_y end
  end
elseif operation == "erase" then
  for _, pixel in ipairs(params.pixels) do image_coordinates(pixel.x, pixel.y) end
  local transparent = Color{ r=0, g=0, b=0, a=0 }
  for _, pixel in ipairs(params.pixels) do
    draw(pixel.x, pixel.y, transparent)
    count = count + 1
  end
elseif operation == "fill" then
  local start_x, start_y = image_coordinates(params.x, params.y)
  local source = Color(image:getPixel(start_x, start_y))
  local replacement = parse_color(params.color)
  if not same_color(source, replacement) then
    local pending, queued, region, head = {{ x=params.x, y=params.y }}, { [params.x .. "," .. params.y] = true }, {}, 1
    while head <= #pending do
      local point = pending[head]
      head = head + 1
      local image_x, image_y = image_coordinates(point.x, point.y)
      if same_color(Color(image:getPixel(image_x, image_y)), source) then
        table.insert(region, point)
        if #region > max_pixels then error("fill exceeds pixel limit") end
        for _, neighbor in ipairs({
          { x=point.x + 1, y=point.y }, { x=point.x - 1, y=point.y },
          { x=point.x, y=point.y + 1 }, { x=point.x, y=point.y - 1 },
        }) do
          if neighbor.x >= 0 and neighbor.x < sprite.width and neighbor.y >= 0 and neighbor.y < sprite.height then
            local key = neighbor.x .. "," .. neighbor.y
            if not queued[key] then
              queued[key] = true
              table.insert(pending, neighbor)
            end
          end
        end
      end
    end
    for _, point in ipairs(region) do
      draw(point.x, point.y, replacement)
      count = count + 1
    end
  end
else
  error("unsupported drawing operation")
end

commit_image()
sprite:saveAs(input_path)
sprite:close()
print("__ASEPRITE_MCP_DRAW_RESULT__" .. count)
