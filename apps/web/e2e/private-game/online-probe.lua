-- Tests only, after tests/browser/probe.lua: what this device shows of an online match, with the numbers all share.
local Online
local function place(player) return ('%.0f,%.0f'):format(player.x, player.y) end
function ONLINE_REPORT()
  Online = Online or require('port.online')
  local told = Online.report()
  if told.phase == 'solo' then return love.system.openURL('probe:online|solo') end
  -- Rounds of so many seconds, where the match is led.
  if ROUND and told.leads and _G.gameState == 'playing' and _G.gameTimer > ROUND then _G.gameTimer = ROUND end
  -- As much ash as the end of a long round has.
  if ASH and told.leads and #(_G.volcanicDebris or {}) > 3 and #_G.volcanicDebris < 160 then
    for i = 1, 40 do
      local copy = {}
      for name, value in pairs(_G.volcanicDebris[1]) do copy[name] = value end
      copy.x, copy.y = i * 60, i * 4
      table.insert(_G.volcanicDebris, copy)
    end
  end
  local lines = { told.phase, tostring(told.leads), told.run, told.term, told.place or 0, _G.gameState,
    ('%.2f'):format(_G.gameTimer or 0), _G.currentMapId or '', tostring(told.copied) }
  local apes = {}
  if told.place and _G.players then
    for _, player in ipairs(_G.players) do
      local flags = (player.isCPU and 'c' or 'h') .. (player.isDodging and 'd' or '') .. (player.isMeleeAttacking and 'm' or '')
        .. (player.hasKey and 'k' or '') .. (player.hasRIFLE and 'r' or '')
      apes[told.number(player.id)] = table.concat({ player.x, player.y, player.bananas, flags, player.colorIndex,
        roundWins[player.id] or 0 }, ' ')
    end
  end
  lines[#lines + 1] = table.concat(apes, ';')
  for _, kind in ipairs { 'bananas', 'items', 'chests', 'bananaTrees', 'groundDrops', 'lavaballs' } do
    local places = {}
    for i, one in ipairs(_G[kind] or {}) do
      places[i] = place(kind == 'lavaballs' and { x = one.targetX, y = one.targetY } or one)
        .. (one.state and ':' .. one.state or '') .. (one.bananaCount and ':' .. one.bananaCount or '')
    end
    table.sort(places)
    lines[#lines + 1] = table.concat(places, ' ')
  end
  lines[#lines + 1] = table.concat({ #(_G.thrownBananas or {}), #(_G.volcanicDebris or {}), currentRound }, ' ')
  local winners = {}
  for i, winner in ipairs(_G.matchWinners or {}) do winners[i] = told.number(winner) end
  table.sort(winners)
  lines[#lines + 1] = table.concat(winners, ' ')
  local picks = {}
  for seat, pick in pairs(told.picks) do picks[#picks + 1] = seat .. ':' .. pick.color .. (pick.ready and 'r' or '') end
  table.sort(picks)
  lines[#lines + 1] = table.concat(picks, ' ')
  love.system.openURL('probe:online|' .. table.concat(lines, '|'))
end
