-- SPDX-License-Identifier: CC0-1.0
-- Original synthetic LÖVE fixture for the editor's controls (OGM #4431).
local first = love.ogm.design

local function log(...) love.system.openURL('fixture:' .. table.concat({ ... }, '|')) end
local function hex(text)
  return (tostring(text):gsub('.', function(byte) return ('%02x'):format(byte:byte()) end))
end

-- Read by two functions, as a game's constant is.
local speed = 0
local function step() return speed end
local function reach() return speed * 2 end

local ticks, shown = 0, nil
log('first', tostring(first['player.speed']), hex(first['title.text']))

love.ogm.onDesign(function(design, changed)
  if design['player.speed'] == 13 then error('thirteen') end
  love.ogm.set(step, 'speed', design['player.speed'])
  local ids = {}
  for id in pairs(changed) do ids[#ids + 1] = id end
  table.sort(ids)
  log('design', design['player.speed'], reach(), table.concat(ids, ','), hex(design['title.text']))
end)

love.ogm.onAction(function(id) log('action', id) end)

function love.update()
  ticks = ticks + 1
  if step() ~= shown then
    shown = step()
    log('frame', shown)
  end
end

function love.draw()
  love.graphics.rectangle('fill', 0, 0, step() * 20, 90)
  love.graphics.rectangle('fill', 0, 90, 320, 90)
end

function love.focus(focused) log('focus', tostring(focused), ticks) end
