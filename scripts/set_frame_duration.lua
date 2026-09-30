-- Fixed frame-duration script called by the MCP bridge. It accepts only validated CLI script params.
local input_path = app.params.input_path
local frame_index = tonumber(app.params.frame_index)
local duration_ms = tonumber(app.params.duration_ms)

if not input_path or input_path == "" then error("input_path is required") end
if not frame_index or frame_index < 0 or frame_index % 1 ~= 0 then error("frame_index must be a non-negative integer") end
if not duration_ms or duration_ms < 1 or duration_ms > 65535 or duration_ms % 1 ~= 0 then
  error("duration_ms must be an integer between 1 and 65535")
end

local sprite = app.open(input_path)
if not sprite then error("could not open input_path") end
if frame_index >= #sprite.frames then
  error("frame_index out of range: " .. frame_index .. " (sprite has " .. #sprite.frames .. " frames)")
end

local frame = sprite.frames[frame_index + 1]
frame.duration = duration_ms / 1000
local result = frame_index .. "," .. math.floor(frame.duration * 1000 + 0.5)
sprite:saveAs(input_path)
sprite:close()
print("__ASEPRITE_MCP_SET_FRAME_DURATION__" .. result)
