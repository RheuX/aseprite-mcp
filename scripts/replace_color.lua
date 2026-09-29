-- Fixed palette-editing script called by the MCP bridge. It accepts only validated CLI script params.
local input_path = app.params.input_path
local from_color = app.params.from_color
local to_color = app.params.to_color
local layer_name = app.params.layer_name

if not input_path or input_path == "" then error("input_path is required") end
if not from_color or from_color == "" then error("from_color is required") end
if not to_color or to_color == "" then error("to_color is required") end

local function parse_color(value)
  local red, green, blue, alpha = string.match(value, "^#(%x%x)(%x%x)(%x%x)(%x%x)$")
  if not red then
    red, green, blue = string.match(value, "^#(%x%x)(%x%x)(%x%x)$")
    alpha = "FF"
  end
  if not red then error("invalid color") end
  return Color{ r=tonumber(red, 16), g=tonumber(green, 16), b=tonumber(blue, 16), a=tonumber(alpha, 16) }
end

local sprite = app.open(input_path)
if not sprite then error("could not open input_path") end
if sprite.colorMode ~= ColorMode.RGB then error("replace_color supports RGB sprites only") end

local function visit_layers(layers, visitor)
  for _, layer in ipairs(layers) do
    visitor(layer)
    if layer.isGroup then visit_layers(layer.layers, visitor) end
  end
end

local targets = {}
if layer_name and layer_name ~= "" then
  visit_layers(sprite.layers, function(layer)
    if layer.name == layer_name then table.insert(targets, layer) end
  end)
  if #targets == 0 then error("layer not found: " .. layer_name) end
  if #targets > 1 then error("layer target is ambiguous: " .. layer_name) end
  if not targets[1].isImage then error("layer is not an image layer: " .. layer_name) end
else
  visit_layers(sprite.layers, function(layer)
    if layer.isImage then table.insert(targets, layer) end
  end)
end

local source = parse_color(from_color)
local replacement = parse_color(to_color)
local count = 0
local is_no_op = source.red == replacement.red and source.green == replacement.green
  and source.blue == replacement.blue and source.alpha == replacement.alpha
if not is_no_op then
  for _, layer in ipairs(targets) do
    local cel = layer:cel(1)
    if cel then
      local image = cel.image
      for y = 0, image.height - 1 do
        for x = 0, image.width - 1 do
          local pixel = image:getPixel(x, y)
          local color = Color(pixel)
          if color.alpha > 0 and color.red == source.red and color.green == source.green and color.blue == source.blue and color.alpha == source.alpha then
            image:drawPixel(x, y, replacement)
            count = count + 1
          end
        end
      end
    end
  end
end

if not is_no_op then sprite:saveAs(input_path) end
sprite:close()
print("__ASEPRITE_MCP_REPLACE_COLOR_RESULT__" .. count)
