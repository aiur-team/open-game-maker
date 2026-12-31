-- The player's Music and Game effects levels. LÖVE games load music as 'stream' sources and effects as 'static' ones.
-- Each source keeps the volume the game gave it; what plays is that times the player's level for its kind.
local music, effects = 1, 1
local wanted = setmetatable({}, { __mode = 'k' })
local setVolume, getVolume, clone

local function apply(source)
  setVolume(source, wanted[source] * (source:getType() == 'stream' and music or effects))
end

local function wrap(source)
  local methods = getmetatable(source)
  setVolume, getVolume, clone = methods.setVolume, methods.getVolume, methods.clone
  function methods.setVolume(self, volume)
    wanted[self] = volume
    apply(self)
  end
  function methods.getVolume(self)
    return wanted[self] or getVolume(self)
  end
  function methods.clone(self)
    local copy = clone(self)
    copy:setVolume(self:getVolume())
    return copy
  end
end

for _, name in ipairs({ 'newSource', 'newQueueableSource' }) do
  local create = love.audio and love.audio[name]
  if create then
    love.audio[name] = function(...)
      local source = create(...)
      if not setVolume then wrap(source) end
      source:setVolume(1)
      return source
    end
  end
end

return function(nextMusic, nextEffects)
  music, effects = nextMusic or music, nextEffects or effects
  -- A source the game has released raises an error.
  for source in pairs(wanted) do pcall(apply, source) end
end
