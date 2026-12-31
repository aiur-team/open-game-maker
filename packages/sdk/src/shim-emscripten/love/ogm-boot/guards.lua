local read = love.filesystem.read
local load = love.filesystem.load
local identity = love.filesystem.getIdentity()
local setIdentity = love.filesystem.setIdentity

function love.filesystem.setIdentity(_, appendToPath)
  return setIdentity(identity, appendToPath)
end

function love.filesystem.read(first, ...)
  local nextArg = select(1, ...)
  local path = (first == 'string' or first == 'data') and type(nextArg) == 'string' and nextArg or first
  if type(path) == 'string' and not love.filesystem.getInfo(path) then
    return nil, 'File does not exist: ' .. path
  end
  return read(first, ...)
end

function love.filesystem.load(path, ...)
  if type(path) == 'string' and not love.filesystem.getInfo(path) then
    return nil, 'File does not exist: ' .. path
  end
  return load(path, ...)
end

if love.math then love.math.triangulate = require('ogm-boot.triangulate') end

love.thread = love.thread or {}
function love.thread.newThread()
  return {
    start = function() end,
    wait = function() end,
    isRunning = function() return false end,
    getError = function() return nil end,
  }
end
local channels = {}
local function newChannel()
  local queue = {}
  return {
    push = function(_, value) table.insert(queue, value); return true end,
    pop = function() return table.remove(queue, 1) end,
    peek = function() return queue[1] end,
    getCount = function() return #queue end,
    clear = function() queue = {} end,
    demand = function() return table.remove(queue, 1) end,
    supply = function(_, value) table.insert(queue, value); return true end,
    performAtomic = function(_, callback, ...) return callback(...) end,
  }
end
love.thread.newChannel = newChannel
function love.thread.getChannel(name)
  if not channels[name] then channels[name] = newChannel() end
  return channels[name]
end

local openURL = love.system and love.system.openURL
if openURL then
  function love.system.openURL(url)
    return openURL('ogm-url:' .. tostring(url))
  end
end
if love.keyboard and openURL then
  local setTextInput = love.keyboard.setTextInput
  function love.keyboard.setTextInput(enabled, x, y, width, height)
    -- SDL must enable its text events; the shim manages the browser field and its rectangle.
    setTextInput(enabled)
    local values = { enabled and '1' or '0', x or 0, y or 0, width or 0, height or 0 }
    return openURL('ogm-text:' .. table.concat(values, ','))
  end
end
-- `love.ogm` is there only under OGM. `love.ogm.controls(name)` picks a control set of the manifest for the screen now
-- showing. `love.ogm.inPlay(false)` says that the player is on the title or in the menus before a game, `true` that a
-- game is going on. A game can call both on every update.
if openURL then
  local shown, playing
  love.ogm = {
    controls = function(name)
      if name == shown then return end
      shown = name
      openURL('ogm-controls:' .. tostring(name))
    end,
    inPlay = function(value)
      value = not not value
      if value == playing then return end
      playing = value
      openURL('ogm-in-play:' .. tostring(value))
    end,
  }
end

return { openURL = openURL }
