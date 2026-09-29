local output_path = app.params.output_path

local sprite = Sprite(2, 2, ColorMode.INDEXED)
sprite.transparentColor = 0
local palette = sprite.palettes[1]
palette:setColor(0, Color{ r=255, g=0, b=0, a=255 })
local layer = sprite.layers[1]
layer.name = "Background"
app.command.BackgroundFromLayer()
for y = 0, 1 do
  for x = 0, 1 do
    layer:cel(1).image:drawPixel(x, y, 0)
  end
end
sprite:saveAs(output_path)
sprite:close()
