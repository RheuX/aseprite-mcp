-- Fixed read-only script called by the MCP bridge.
local render_composite = dofile(app.fs.joinPath(app.fs.filePath(debug.getinfo(1, "S").source:sub(2)), "render_composite.lua"))
local sprite = app.open(app.params.input_path)
if not sprite then error("could not open input_path") end

local frame_index = tonumber(app.params.frame_index)
if not frame_index or frame_index < 0 or frame_index % 1 ~= 0 or frame_index >= #sprite.frames then
  error("frame_index out of range: " .. tostring(frame_index) .. " (sprite has " .. #sprite.frames .. " frames)")
end

local scale = tonumber(app.params.scale)
local width = sprite.width * scale
local height = sprite.height * scale
local max_pixels = tonumber(app.params.max_pixels)
local max_dimension = tonumber(app.params.max_dimension)
if width > max_dimension or height > max_dimension then
  error("preview would exceed " .. max_dimension .. " pixels per side; choose a smaller scale")
end
if width * height > max_pixels then
  error("preview would exceed " .. max_pixels .. " pixels; choose a smaller scale")
end

local image = render_composite(sprite, frame_index + 1)
if scale ~= 1 then image:resize{ width = width, height = height, method = "nearest" } end
image:saveAs(app.params.output_path)
sprite:close()
