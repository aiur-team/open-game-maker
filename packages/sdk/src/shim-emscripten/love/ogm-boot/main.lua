require('ogm-boot.guards')
local setVolumes = require('ogm-boot.volumes')
local design = require('ogm-boot.design')
require('ogm-boot.online')
local networkFrame = require('ogm-boot.network')
require('game-main')

local run = love.run
function love.run(...)
  local frame = run(...)
  local paused = false
  return function(...)
    local volumes = io.open('/ogm-volumes', 'r')
    if volumes then
      setVolumes(volumes:read('*n', '*n'))
      volumes:close()
      os.remove('/ogm-volumes')
    end
    -- Before the control, which returns: a design and a pause sent together both happen.
    design.turn()
    local file = io.open('/ogm-control', 'r')
    if file then
      local message = file:read('*a')
      file:close()
      os.remove('/ogm-control')
      if message == 'pause' then
        paused = true
        if love.focus then love.focus(false) end
      end
      if message == 'resume' then
        paused = false
        if love.timer then love.timer.step() end
        if love.focus then love.focus(true) end
      end
      if message == 'quit' and love.quit then love.quit() end
      if message == 'bridge' and paused then design.redraw() end
      return
    end
    local status, restart = frame(...)
    networkFrame()
    return status, restart
  end
end
