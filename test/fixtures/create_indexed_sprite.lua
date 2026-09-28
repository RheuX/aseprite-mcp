local output_path = app.params.output_path

local sprite = Sprite(16, 16, ColorMode.INDEXED)
sprite.transparentColor = 3
local spec = ImageSpec(sprite.spec)
spec.width = 2
spec.height = 2
spec.transparentColor = sprite.transparentColor
local image = Image(spec)
image:clear()
image:drawPixel(0, 0, Color{ r=0, g=255, b=0, a=255 })
local layer = sprite:newLayer()
layer.name = "Indexed Sparse"
local cel = sprite:newCel(layer, 1, image)
cel.position = Point(5, 5)
sprite:saveAs(output_path)
sprite:close()
