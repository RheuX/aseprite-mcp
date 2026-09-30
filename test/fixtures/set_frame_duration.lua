local input_path = app.params.input_path
local frame_index = tonumber(app.params.frame_index)
local duration_ms = tonumber(app.params.duration_ms)

local sprite = app.open(input_path)
sprite.frames[frame_index + 1].duration = duration_ms / 1000
sprite:saveAs(input_path)
sprite:close()
