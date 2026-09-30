-- Fixed tag-creation script called by the MCP bridge. It accepts only validated CLI script params.
local input_path = app.params.input_path
local name = app.params.name
local from_frame = tonumber(app.params.from_frame)
local to_frame = tonumber(app.params.to_frame)
local direction = app.params.direction

local directions = {
  forward = AniDir.FORWARD,
  reverse = AniDir.REVERSE,
  pingpong = AniDir.PING_PONG,
  pingpong_reverse = AniDir.PING_PONG_REVERSE,
}

if not input_path or input_path == "" then error("input_path is required") end
if not name or name == "" then error("name is required") end
if not from_frame or from_frame < 0 or from_frame % 1 ~= 0 then error("from_frame must be a non-negative integer") end
if not to_frame or to_frame < 0 or to_frame % 1 ~= 0 then error("to_frame must be a non-negative integer") end
if from_frame > to_frame then error("from_frame must be less than or equal to to_frame") end
if not directions[direction] then error("unsupported tag direction") end

local sprite = app.open(input_path)
if not sprite then error("could not open input_path") end
if to_frame >= #sprite.frames then
  error("to_frame out of range: " .. to_frame .. " (sprite has " .. #sprite.frames .. " frames)")
end
for _, existing in ipairs(sprite.tags) do
  if existing.name == name then error("tag already exists: " .. name) end
end

local tag = sprite:newTag(from_frame + 1, to_frame + 1)
tag.name = name
tag.aniDir = directions[direction]
local result = (tag.fromFrame.frameNumber - 1) .. "," .. (tag.toFrame.frameNumber - 1)
sprite:saveAs(input_path)
sprite:close()
print("__ASEPRITE_MCP_CREATE_TAG__" .. result)
