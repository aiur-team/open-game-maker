-- The editor's side of `love.ogm` (OGM #4431). Values arrive as a Lua table of data, one message on each line.
-- Kept before the game loads, so nothing the game replaces reaches these.
local open, remove, loadstring, setfenv, pcall = io.open, os.remove, loadstring, setfenv, pcall
local listeners, buttons = {}, {}

love.ogm = love.ogm or {}
-- A game may call these wherever `love.ogm` is there, so they are never missing.
love.ogm.controls = love.ogm.controls or function() end
love.ogm.inPlay = love.ogm.inPlay or function() end
love.ogm.design = {}

local function take(path)
  local file = open(path, 'rb')
  if not file then return end
  local text = file:read('*a')
  file:close()
  remove(path)
  return text
end

local function decode(line)
  local chunk = loadstring('return ' .. line, 'ogm-design')
  if not chunk then return end
  setfenv(chunk, {})
  local ok, message = pcall(chunk)
  if ok then return message end
end

local function listed(changed)
  local ids = {}
  for id in pairs(changed) do ids[#ids + 1] = id end
  table.sort(ids)
  return table.concat(ids, ', ')
end

local function tell(callback, changed)
  local ok, message = pcall(callback, love.ogm.design, changed)
  if not ok then print('OGM: onDesign failed for ' .. listed(changed) .. ': ' .. tostring(message)) end
end

local function readDesign()
  local text = take('/ogm-design')
  if not text then return end
  local changed = {}
  for line in text:gmatch('[^\n]+') do
    local message = decode(line)
    if message then
      love.ogm.design = message.design
      for _, id in ipairs(message.changed) do changed[id] = true end
    else
      print('OGM: a design could not be read')
    end
  end
  if next(changed) then
    for _, callback in ipairs(listeners) do tell(callback, changed) end
  end
end

local function readActions()
  local text = take('/ogm-action')
  if not text then return end
  for id in text:gmatch('[^\n]+') do
    if #buttons == 0 then print('OGM: no love.ogm.onAction for ' .. id) end
    for _, callback in ipairs(buttons) do
      local ok, message = pcall(callback, id)
      if not ok then print('OGM: onAction failed for ' .. id .. ': ' .. tostring(message)) end
    end
  end
end

-- `callback(design, changed)`: now with every control, when there are any, and then after each change.
function love.ogm.onDesign(callback)
  listeners[#listeners + 1] = callback
  local all = {}
  for id in pairs(love.ogm.design) do all[id] = true end
  if next(all) then tell(callback, all) end
end

function love.ogm.onAction(callback)
  buttons[#buttons + 1] = callback
end

-- Gives a new value to a local that `fn` uses from outside itself. Every function sharing that local sees it.
function love.ogm.set(fn, name, value)
  if debug and type(fn) == 'function' then
    local index = 1
    while true do
      local found = debug.getupvalue(fn, index)
      if not found then break end
      if found == name then
        debug.setupvalue(fn, index, value)
        return true
      end
      index = index + 1
    end
  end
  print('OGM: love.ogm.set found no local ' .. tostring(name))
  return false
end

-- The values the game starts with are there while it loads.
readDesign()

local function draw()
  love.graphics.origin()
  love.graphics.clear(love.graphics.getBackgroundColor())
  if love.draw then love.draw() end
end

return {
  turn = function()
    readDesign()
    readActions()
  end,
  -- One picture of a paused game. No update runs and the game's clock does not move.
  redraw = function()
    if not (love.graphics and love.graphics.isActive()) then return end
    local ok, message = pcall(draw)
    if not ok then
      love.graphics.setCanvas()
      print('OGM: love.draw failed while paused: ' .. tostring(message))
    end
    love.graphics.present()
  end,
}
