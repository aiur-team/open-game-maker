require('ogm-boot.guards')
local setVolumes = require('ogm-boot.volumes')
require('game-main')

local run = love.run
function love.run(...)
  local frame = run(...)
  return function(...)
    local file = io.open('/ogm-control', 'r')
    if file then
      local message = file:read('*a')
      file:close()
      os.remove('/ogm-control')
      if message == 'pause' and love.focus then love.focus(false) end
      if message == 'resume' then
        if love.timer then love.timer.step() end
        if love.focus then love.focus(true) end
      end
      if message == 'quit' and love.quit then love.quit() end
      return
    end
    local volumes = io.open('/ogm-volumes', 'r')
    if volumes then
      setVolumes(volumes:read('*n', '*n'))
      volumes:close()
      os.remove('/ogm-volumes')
    end
    return frame(...)
  end
end
