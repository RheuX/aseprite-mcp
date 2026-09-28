local input_path = app.params.input_path
local group_name = app.params.group_name
local layer_name = app.params.layer_name

local sprite = app.open(input_path)
if not sprite then error("could not open input_path") end

local group = sprite:newGroup()
group.name = group_name
local layer = sprite:newLayer()
layer.name = layer_name
layer.parent = group
local image = Image(sprite.spec)
image:drawPixel(0, 0, Color{ r=255, g=0, b=0, a=255 })
sprite:newCel(layer, 1, image)

sprite:saveAs(input_path)
sprite:close()
