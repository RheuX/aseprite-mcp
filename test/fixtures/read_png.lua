-- Prints a PNG's canvas size and every non-transparent pixel in canvas coordinates.
local sprite = app.open(app.params.input_path)
if not sprite then error("could not open input_path") end
local image = Image(ImageSpec{ width = sprite.width, height = sprite.height, colorMode = ColorMode.RGB })
image:clear()
image:drawSprite(sprite, 1)
local pc = app.pixelColor
local pixels = {}
for y = 0, sprite.height - 1 do
  for x = 0, sprite.width - 1 do
    local pixel = image:getPixel(x, y)
    if pc.rgbaA(pixel) > 0 then
      table.insert(pixels, string.format("%d,%d=#%02X%02X%02X%02X", x, y, pc.rgbaR(pixel), pc.rgbaG(pixel), pc.rgbaB(pixel), pc.rgbaA(pixel)))
    end
  end
end
print("__PNG__" .. json.encode({ width = sprite.width, height = sprite.height, pixels = pixels }))
sprite:close()
