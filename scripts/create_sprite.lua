-- Fixed script called by the MCP bridge. Input arrives only through CLI script params.
local width = tonumber(app.params.width)
local height = tonumber(app.params.height)
local output_path = app.params.output_path

if not width or width < 1 then error("width must be a positive number") end
if not height or height < 1 then error("height must be a positive number") end
if not output_path or output_path == "" then error("output_path is required") end

local sprite = Sprite(width, height, ColorMode.RGB)
sprite:saveAs(output_path)
sprite:close()
print("Created sprite: " .. output_path)
