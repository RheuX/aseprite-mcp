local input_path = app.params.input_path
local layer_name = app.params.layer_name

local sprite = app.open(input_path)
if not sprite then error("could not open input_path") end

local layer = sprite:newLayer()
layer.name = layer_name
local image = Image(2, 2, sprite.colorMode)
image:drawPixel(0, 0, Color{ r=255, g=0, b=0, a=255 })
local cel = sprite:newCel(layer, 1, image)
cel.position = Point(5, 5)

sprite:saveAs(input_path)
sprite:close()
