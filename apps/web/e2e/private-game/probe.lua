-- Tests only. LÖVE looks in the save folder before the game's own files, so the tests put this file there as port.lua.
-- It tells the page what the game shows and hears, then does what the shipped port.lua does. It changes nothing.
local function say(...)
  local parts = {}
  for i = 1, select('#', ...) do parts[i] = tostring((select(i, ...))) end
  love.system.openURL('probe:' .. table.concat(parts, '|'))
end

local window = love.graphics.getDimensions
local port = require('port.port')
local ready = port.ready
function port.ready()
  local Logger = require('logger')
  local logError = Logger.logError
  -- The game catches its own errors, logs them and goes on.
  function Logger.logError(category, message, data)
    say('problem', category .. ': ' .. message .. ' ' .. tostring(data and data.error) .. '\n' .. debug.traceback())
    return logError(category, message, data)
  end
  function love.errorhandler(message)
    print('PROBLEM ' .. tostring(message) .. debug.traceback())
    say('problem', 'crash: ' .. tostring(message) .. '\n' .. debug.traceback())
    return function() return 1 end
  end
  local pressed, focus = love.keypressed, love.focus
  function love.keypressed(key, ...) say('press', key); return pressed(key, ...) end
  function love.focus(on) say('focus', on); return focus(on) end
  -- The author puts the minimap in the corner of the window that he is given.
  local ui = require('ui')
  local minimap, stands = ui.drawMinimap, nil
  function ui.drawMinimap(players, colors, count, width, height, ...)
    local size = _G.cameraZoomFactor
    local right, bottom = width - 10 - 8 * size, height - 10 - 8 * size
    local text = table.concat({ right - 200 * size, bottom - 150 * size, right, bottom }, '|')
    if text ~= stands then stands = text; say('minimap', text) end
    return minimap(players, colors, count, width, height, ...)
  end
  ready()
  local released = love.keyreleased
  function love.keyreleased(key, ...) say('release', key); return released(key, ...) end

  local words, shown = {}, nil
  -- Where the middle of each text stands on the page, in thousandths, and how high its line is, in thousandths too.
  local spots, stood = {}, nil
  for _, name in ipairs { 'print', 'printf' } do
    local write = love.graphics[name]
    love.graphics[name] = function(text, x, y, limit, align, ...)
      words[#words + 1] = tostring(text)
      local font = love.graphics.getFont()
      local size = name == 'printf' and select(2, ...) or 1
      local width = name == 'printf' and limit or font:getWidth(text)
      local left = align == 'left' and x + math.min(font:getWidth(text), width) / 2 * size or x + width / 2 * size
      local w, h = window()
      local middle, top = love.graphics.transformPoint(left, y)
      local _, bottom = love.graphics.transformPoint(left, y + font:getHeight() * size)
      local start = love.graphics.transformPoint(left - math.min(font:getWidth(text), width) / 2 * size, y)
      spots[#spots + 1] = string.format('%d %d %.1f %d', middle / w * 1000, (top + bottom) / 2 / h * 1000, (bottom - top) / h * 1000,
        (middle - start) / w * 1000)
      return write(text, x, y, limit, align, ...)
    end
  end
  -- Where each score stands on the page: left, top, right, bottom, as parts of it.
  local scores, placed = {}, nil
  local panel = drawPlayerScorePanel
  function drawPlayerScorePanel(x, y, width, height, ...)
    local left, top = love.graphics.transformPoint(x, y)
    local right, bottom = love.graphics.transformPoint(x + width, y + height)
    local w, h = window()
    scores[#scores + 1] = table.concat({ left / w, top / h, right / w, bottom / h }, ' ')
    return panel(x, y, width, height, ...)
  end
  -- The colour of the player at the screen.
  local color = 0
  local characters = ui.drawCharacterSelect
  function ui.drawCharacterSelect(width, height, count, colors, chosen, ...)
    color = chosen[1]
    return characters(width, height, count, colors, chosen, ...)
  end
  local update, draw = love.update, love.draw
  local updates, busy, frames, since = 0, 0, 0, 0
  function love.update(dt)
    local start = love.timer.getTime()
    update(dt)
    -- The author's own key for the end of a match, for the tests that ask for it.
    if VICTORY and _G.gameState == 'playing' then
      VICTORY = false
      pressed('f9', 'f9', false)
    end
    busy = busy + love.timer.getTime() - start
    updates = updates + 1
  end
  function love.draw()
    -- tests/online/probe.lua, in the tests of online matches.
    if ONLINE_REPORT then ONLINE_REPORT() end
    words, scores, spots = {}, {}, {}
    local start = love.timer.getTime()
    draw()
    busy = busy + love.timer.getTime() - start
    frames = frames + 1
    local text = table.concat(words, '\n')
    if text ~= shown then
      shown = text
      say('words', text)
    end
    local all = table.concat(spots, '\n')
    if all ~= stood then
      stood = all
      say('spots', all)
    end
    local places = table.concat(scores, '|')
    if places ~= placed then
      placed = places
      say('scores', places)
    end
    local player = _G.players and _G.players[1]
    local wins = {}
    for i = 1, 4 do wins[i] = (_G.roundWins or {})[i] or 0 end
    if start - since > 1 then
      say('speed', frames / (start - since), busy / frames * 1000, collectgarbage('count'), love.audio.getActiveSourceCount())
      since, frames, busy = start, 0, 0
    end
    say('state', updates, _G.gameState, player and player.x or 0, player and player.y or 0,
      player and player.bananas or 0, _G.gameTimer or 0, table.concat(wins, ' '),
      color, _G.selectedMapIndex or 0,
      _G.cameraZoomFactor or 0, love.graphics.getWidth(), love.graphics.getHeight())
  end
end
say('loaded')
return port
