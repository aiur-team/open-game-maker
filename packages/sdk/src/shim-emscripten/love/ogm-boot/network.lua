-- A game that asks for `enet` or `socket` gets the room instead of the network that a browser does not have.
local engineSocket = package.preload.socket
package.loaded.enet, package.loaded.socket = nil, nil
package.preload.enet = function() return require('ogm-boot.enet') end
if engineSocket then
  package.preload.socket = function(...) return require('ogm-boot.udp')(engineSocket(...)) end
end

-- After each frame of the game: what it sent goes out now, not with its next one.
return function()
  local wire = package.loaded['ogm-boot.wire']
  if wire then wire.nextFrame() end
end
