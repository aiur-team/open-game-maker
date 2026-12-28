-- SPDX-License-Identifier: CC0-1.0
-- Original synthetic LÖVE fixture for a room: it answers every message, as the peer that the room put on seat 1.
local online = love.ogm.online
local function log(...) love.system.openURL('fixture:' .. table.concat({ ... }, '|')) end
log('room', tostring(online.room))
online.invite()

local shown
function love.update()
  for _, message in ipairs(online.receive()) do
    log('heard', message.from, message.text)
    online.send('back, ' .. message.text, message.from)
  end
  local room = online.room
  local text = room and table.concat({ room.seat, #room.seats, tostring(room.match), room.missed }, ' ') or 'none'
  if text ~= shown then
    shown = text
    log('room', text)
    if room and not room.match then online.ready(true) end
  end
end

-- The frame counts as shown only once something is drawn.
function love.draw() love.graphics.rectangle('fill', 0, 0, 320, 180) end
