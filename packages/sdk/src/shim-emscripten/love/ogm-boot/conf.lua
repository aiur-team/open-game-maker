if love.filesystem.getInfo('game-conf.lua') then
  require('game-conf')
end

local gameConf = love.conf
function love.conf(t)
  if gameConf then gameConf(t) end
  t.identity = __OGM_IDENTITY__
  t.version = '11.5'
end
