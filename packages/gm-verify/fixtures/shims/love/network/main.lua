-- SPDX-License-Identifier: CC0-1.0
-- Original synthetic LÖVE fixture: a game with its own network code, written as for a desktop. Only the
-- buttons of the test know OGM.
-- The first player hosts and also plays through a client of its own, as many games do.
local enet = require('enet')
local socket = require('socket')
local function log(...) love.system.openURL('fixture:' .. table.concat({ ... }, '|')) end
local PORT = 22122

log('engine', type(socket.tcp), type(socket.gettime()), enet.linked_version())

-- Finds a game in the local network by asking everybody, and answers when it hosts one.
local search = assert(socket.udp())
search:settimeout(0)
search:setoption('broadcast', true)
log('bind', tostring(search:setsockname('*', 22123)), tostring((socket.udp():setsockname('*', 22123))))

-- A socket with one fixed partner, set before there is a room.
local probe, answers = assert(socket.udp())
assert(probe:setpeername('localhost', 22124))

local server, client, link, asked, leader
local shown = {}
local big = ('\0\1\2\255'):rep(20000)
local wanted, moves, heard = 0, 0, 0

local function serve()
  local event = server:service(100)
  while event do
    if event.type == 'connect' then
      log('server', 'connect', tostring(event.peer), event.data)
      event.peer:send(big, 1)
    elseif event.type == 'disconnect' then
      log('server', 'disconnect', tostring(event.peer), event.data)
    elseif event.data:sub(1, 5) == 'count' then
      wanted = wanted + 1
      event.peer:send('echo ' .. event.data)
    elseif event.data == 'kick me' then
      -- The goodbye has to wait behind all of this.
      for _ = 1, 5 do event.peer:send(big, 1) end
      event.peer:disconnect(7)
    end
    event = server:service()
  end
  moves = moves + 1
  server:broadcast('move ' .. moves, 0, 'unreliable')
end

local sent, back, lastMove, turned = 0, 0, 0, false
local function play()
  local event = client:service(0)
  while event do
    if event.type == 'connect' then
      sent, back, lastMove = 0, 0, 0
      log('client', 'connect', tostring(event.peer), event.peer:state())
    elseif event.type == 'disconnect' then
      log('client', 'disconnect', event.data, event.peer:state())
      link = nil
    elseif event.channel == 1 then
      log('client', 'big', #event.data, tostring(event.data == big))
    elseif event.data:sub(1, 4) == 'move' then
      local number = tonumber(event.data:sub(6))
      if number <= lastMove then log('client', 'backwards') end
      lastMove, heard = number, heard + 1
      if heard == 100 then log('client', 'moves') end
    else
      back = back + 1
      if event.data ~= 'echo count ' .. back then log('client', 'order', event.data, back) end
      if back == 300 then log('client', 'counted', tostring(link:round_trip_time() < 1000)) end
    end
    event = client:check_events()
  end
  -- Several a frame, far more than the room would take one by one.
  for _ = 1, 3 do
    if link and link:state() == 'connected' and sent < 300 then
      sent = sent + 1
      link:send('count ' .. sent)
    end
  end
end

local time = 0
function love.update(dt)
  time = time + dt
  local data, ip, port = search:receivefrom()
  while data do
    if data == 'who hosts?' and server then search:sendto('I do', ip, port) end
    if data == 'I do' and not leader then
      leader = ip
      log('found', ip, port)
    end
    data, ip, port = search:receivefrom()
  end
  local answer = probe:receive()
  if answer then log('probe', answer, tostring(probe:getpeername())) end
  if answers then data, ip, port = answers:receivefrom() end
  if data then answers:sendto('back ' .. data, ip, port) end
  if not leader and (not asked or time - asked > 0.5) then
    asked = time
    probe:send('hello')
    search:sendto('who hosts?', '255.255.255.255', 22123)
  end
  if server then serve() end
  if client then play() end
end

love.ogm.onAction(function(key)
  if key == 'net.host' then
    local why
    server, why = enet.host_create('*:' .. PORT, 8, 2)
    log('host', tostring(server ~= nil), why or '')
    if server then
      answers = socket.udp()
      answers:setsockname('*', 22124)
    end
    if server then log('twice', tostring((enet.host_create('*:' .. PORT)))) end
  elseif key == 'net.join' then
    client = client or enet.host_create(nil, 1, 2)
    link = client:connect('203.0.113.9:' .. PORT, 2, 42)
  elseif key == 'net.kick' then link:send('kick me')
  elseif key == 'net.leave' then link:disconnect(3)
  end
end)

function love.draw() love.graphics.rectangle('fill', 0, 0, 320, 180) end
