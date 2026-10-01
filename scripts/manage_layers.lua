-- Fixed layer-management script called by the MCP bridge. It accepts only validated CLI script params.
local input_path = app.params.input_path
local operation = app.params.operation
local layer_name = app.params.layer_name
local new_name = app.params.new_name
local visible = app.params.visible
local parent_group = app.params.parent_group

if not input_path or input_path == "" then error("input_path is required") end
if not layer_name or layer_name == "" then error("layer_name is required") end
if operation ~= "create" and operation ~= "create_group" and operation ~= "move" and operation ~= "rename" and operation ~= "delete" and operation ~= "set_visibility" then
  error("unsupported layer operation")
end

local selector = dofile(app.fs.joinPath(app.fs.filePath(debug.getinfo(1, "S").source:sub(2)), "layer_selector.lua"))

local sprite = app.open(input_path)
if not sprite then error("could not open input_path") end

-- Names only need to be unique among siblings; same-named layers in different groups are
-- targeted by path, and bare-name selectors that match several layers are rejected.
local function require_unique_sibling_name(parent, name)
  for _, sibling in ipairs(parent.layers) do
    if sibling.name == name then error("layer already exists: " .. selector.path(sprite, sibling)) end
  end
end

if operation == "create" or operation == "create_group" then
  local parent = sprite
  if parent_group and parent_group ~= "" then
    parent = selector.require(sprite, parent_group)
    if not parent.isGroup then error("parent_group is not a group: " .. parent_group) end
  end
  require_unique_sibling_name(parent, layer_name)
  local layer = operation == "create" and sprite:newLayer() or sprite:newGroup()
  layer.name = layer_name
  if parent ~= sprite then layer.parent = parent end
  print("__ASEPRITE_MCP_LAYER_PATH__" .. selector.path(sprite, layer))
elseif operation == "move" then
  local layer = selector.require(sprite, layer_name)
  local parent = sprite
  if parent_group and parent_group ~= "" then
    parent = selector.require(sprite, parent_group)
    if not parent.isGroup then error("parent_group is not a group: " .. parent_group) end
    -- Reparenting a group under itself or one of its descendants would detach it from the tree.
    local ancestor = parent
    while ancestor ~= sprite do
      if ancestor == layer then error("cannot move a group into itself or its descendants: " .. layer_name) end
      ancestor = ancestor.parent
    end
  end
  -- Assigning Layer.parent always restacks the layer on top of that parent, so a layer that is
  -- already there is left in place and the file is not rewritten.
  if layer.parent == parent then
    print("__ASEPRITE_MCP_LAYER_PATH__" .. selector.path(sprite, layer))
    sprite:close()
    return
  end
  require_unique_sibling_name(parent, layer.name)
  layer.parent = parent
  print("__ASEPRITE_MCP_LAYER_PATH__" .. selector.path(sprite, layer))
elseif operation == "rename" then
  if not new_name or new_name == "" then error("new_name is required") end
  local layer = selector.require(sprite, layer_name)
  require_unique_sibling_name(layer.parent, new_name)
  layer.name = new_name
elseif operation == "delete" then
  sprite:deleteLayer((selector.require(sprite, layer_name)))
else
  if visible ~= "true" and visible ~= "false" then error("visible must be true or false") end
  selector.require(sprite, layer_name).isVisible = visible == "true"
end

sprite:saveAs(input_path)
sprite:close()
