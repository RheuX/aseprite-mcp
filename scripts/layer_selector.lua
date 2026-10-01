-- Shared layer lookup for the bundled scripts. A selector matches a layer by its exact name or by its
-- full slash-separated path from the root, such as "Hair/hair_001"; more than one match is an error.
local M = {}

function M.visit(layers, parent_path, visitor)
  for _, layer in ipairs(layers) do
    local path = parent_path and (parent_path .. "/" .. layer.name) or layer.name
    visitor(layer, path)
    if layer.isGroup then M.visit(layer.layers, path, visitor) end
  end
end

function M.matches(sprite, selector)
  local matches = {}
  M.visit(sprite.layers, nil, function(layer, path)
    if layer.name == selector or path == selector then table.insert(matches, { layer = layer, path = path }) end
  end)
  return matches
end

-- Returns the single matching layer and its path, or nil when nothing matches.
function M.find(sprite, selector)
  local matches = M.matches(sprite, selector)
  if #matches > 1 then error("layer target is ambiguous: " .. selector) end
  if #matches == 0 then return nil end
  return matches[1].layer, matches[1].path
end

function M.require(sprite, selector)
  local layer, path = M.find(sprite, selector)
  if not layer then error("layer not found: " .. selector) end
  return layer, path
end

function M.path(sprite, layer)
  local path = layer.name
  local parent = layer.parent
  while parent ~= sprite do
    path = parent.name .. "/" .. path
    parent = parent.parent
  end
  return path
end

return M
