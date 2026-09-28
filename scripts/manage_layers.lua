-- Fixed layer-management script called by the MCP bridge. It accepts only validated CLI script params.
local input_path = app.params.input_path
local operation = app.params.operation
local layer_name = app.params.layer_name
local new_name = app.params.new_name
local visible = app.params.visible

if not input_path or input_path == "" then error("input_path is required") end
if not layer_name or layer_name == "" then error("layer_name is required") end
if operation ~= "create" and operation ~= "rename" and operation ~= "delete" and operation ~= "set_visibility" then
  error("unsupported layer operation")
end

local sprite = app.open(input_path)
if not sprite then error("could not open input_path") end

local function visit_layers(layers, visitor)
  for _, layer in ipairs(layers) do
    visitor(layer)
    if layer.isGroup then visit_layers(layer.layers, visitor) end
  end
end

local function matching_layers(name)
  local matches = {}
  visit_layers(sprite.layers, function(candidate)
    if candidate.name == name then table.insert(matches, candidate) end
  end)
  return matches
end

local function require_one_layer(name)
  local matches = matching_layers(name)
  if #matches == 0 then error("layer not found: " .. name) end
  if #matches > 1 then error("layer target is ambiguous: " .. name) end
  return matches[1]
end

if operation == "create" then
  if #matching_layers(layer_name) > 0 then error("layer already exists: " .. layer_name) end
  local layer = sprite:newLayer()
  layer.name = layer_name
elseif operation == "rename" then
  if not new_name or new_name == "" then error("new_name is required") end
  local layer = require_one_layer(layer_name)
  if #matching_layers(new_name) > 0 then error("layer already exists: " .. new_name) end
  layer.name = new_name
elseif operation == "delete" then
  sprite:deleteLayer(require_one_layer(layer_name))
else
  if visible ~= "true" and visible ~= "false" then error("visible must be true or false") end
  require_one_layer(layer_name).isVisible = visible == "true"
end

sprite:saveAs(input_path)
sprite:close()
