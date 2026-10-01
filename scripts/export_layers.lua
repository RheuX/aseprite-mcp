-- Fixed read-only export script called by the MCP bridge. It accepts structured JSON only.
-- jobs_json is a list of { layers = { selector, ... }, output_path = "..." }; each job renders
-- only its selected layers. Each job sets every layer's visibility from the saved state, in
-- memory only; the source sprite is closed without saving.
local input_path = app.params.input_path
local jobs_json = app.params.jobs_json

if not input_path or input_path == "" then error("input_path is required") end
if not jobs_json or jobs_json == "" then error("jobs_json is required") end

-- Decoded JSON values are read-only userdata, so resolved jobs are rebuilt as plain tables.
local decoded_jobs = json.decode(jobs_json)
local selector = dofile(app.fs.joinPath(app.fs.filePath(debug.getinfo(1, "S").source:sub(2)), "layer_selector.lua"))
local sprite = app.open(input_path)
if not sprite then error("could not open input_path") end
local frame_index = tonumber(app.params.frame_index)
if not frame_index or frame_index < 0 or frame_index % 1 ~= 0 then error("frame_index must be a non-negative integer") end
if frame_index >= #sprite.frames then
  error("frame_index out of range: " .. frame_index .. " (sprite has " .. #sprite.frames .. " frames)")
end

-- Resolve every selector before writing anything so a bad name never leaves partial output.
local jobs = {}
for _, decoded in ipairs(decoded_jobs) do
  local job = { output_path = decoded.output_path, targets = {}, paths = {} }
  for _, layer_name in ipairs(decoded.layers) do
    local layer, path = selector.require(sprite, layer_name)
    table.insert(job.targets, layer)
    table.insert(job.paths, path)
  end
  table.insert(jobs, job)
end

local all_layers = {}
selector.visit(sprite.layers, nil, function(layer)
  table.insert(all_layers, { layer = layer, visible = layer.isVisible })
end)

local function is_ancestor(ancestor, layer)
  local parent = layer.parent
  while parent ~= sprite do
    if parent == ancestor then return true end
    parent = parent.parent
  end
  return false
end

local function any_target(targets, predicate)
  for _, target in ipairs(targets) do
    if predicate(target) then return true end
  end
  return false
end

local results = {}
for _, job in ipairs(jobs) do
  -- Targets and their ancestors render even if hidden; descendants of a target group keep their
  -- own visibility so a group respects its children; every other layer is hidden.
  for _, entry in ipairs(all_layers) do
    local layer = entry.layer
    if any_target(job.targets, function(target) return target == layer or is_ancestor(layer, target) end) then
      layer.isVisible = true
    elseif any_target(job.targets, function(target) return is_ancestor(target, layer) end) then
      layer.isVisible = entry.visible
    else
      layer.isVisible = false
    end
  end

  -- Render to RGB at full canvas size so pixel coordinates match the source and indexed
  -- transparency resolves to alpha instead of a palette index.
  local image = Image(ImageSpec{ width = sprite.width, height = sprite.height, colorMode = ColorMode.RGB })
  image:clear()
  image:drawSprite(sprite, frame_index + 1)
  image:saveAs(job.output_path)
  table.insert(results, job.paths)
end

sprite:close()
print("__ASEPRITE_MCP_EXPORT_LAYERS__" .. json.encode(results))
