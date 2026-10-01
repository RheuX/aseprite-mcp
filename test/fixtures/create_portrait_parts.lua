-- 16x16 modular portrait: groups with same-named children, a hidden variant, and an
-- overlapping half-opacity child so group exports exercise visibility, order, and opacity.
local output_path = app.params.output_path

local sprite = Sprite(16, 16, ColorMode.RGB)
sprite:deleteLayer(sprite.layers[1])

local function add_group(name)
  local group = sprite:newGroup()
  group.name = name
  return group
end

local function add_layer(parent, name, pixels)
  local layer = sprite:newLayer()
  layer.name = name
  layer.parent = parent
  local image = Image(sprite.spec)
  for _, pixel in ipairs(pixels) do image:drawPixel(pixel[1], pixel[2], pixel[3]) end
  sprite:newCel(layer, 1, image)
  return layer
end

local red = Color{ r=255, g=0, b=0, a=255 }
local green = Color{ r=0, g=255, b=0, a=255 }
local blue = Color{ r=0, g=0, b=255, a=255 }
local yellow = Color{ r=255, g=255, b=0, a=255 }
local white = Color{ r=255, g=255, b=255, a=255 }

add_layer(add_group("base"), "skin_01", { { 0, 0, white }, { 15, 15, white } })
local eyes = add_group("eyes")
add_layer(eyes, "eyes_01", { { 5, 6, blue } })
add_layer(eyes, "eyes_02", { { 9, 6, green } }).isVisible = false
add_layer(add_group("hair_back"), "hair_01", { { 2, 2, yellow } })
local hair_front = add_group("hair_front")
add_layer(hair_front, "hair_01", { { 12, 1, red }, { 13, 1, red }, { 13, 2, red } })
add_layer(hair_front, "shine", { { 12, 1, green } })
add_layer(hair_front, "tint", { { 13, 1, blue } }).opacity = 128
add_layer(hair_front, "hidden_strand", { { 14, 1, yellow } }).isVisible = false

sprite:saveAs(output_path)
sprite:close()
