-- SPDX-License-Identifier: CC0-1.0
-- A game that never touches `love.ogm`, or one that does but takes no button.
local ticks = 0

function love.update()
  ticks = ticks + 1
  if ticks % 10 == 0 then love.system.openURL('fixture:ticks|' .. ticks) end
end

function love.draw() love.graphics.rectangle('fill', 0, 0, 320, 180) end
