-- `enet` for a game whose code stays as it is: a browser has no UDP, so the packets go through the room.
-- The shape is that of lua-enet, which LÖVE 11.5 carries.
local wire = require('ogm-boot.wire')
local pack, unpack = love.data.pack, love.data.unpack

local CONNECT, ACCEPT, BYE, SURE, LOOSE, PING, PONG = 1, 2, 3, 4, 5, 6, 7
local FROM_CLIENT, FROM_SERVER = 1, 2
local RETRY, GIVE_UP, PING_EVERY = 0.5, 10, 1

local Host, Peer = {}, {}
Host.__index, Peer.__index = Host, Peer
-- Weak, as lua-enet frees a host that the game forgot.
local hosts = setmetatable({}, { __mode = 'k' })

local function each(call)
  for host in pairs(hosts) do
    for _, peer in pairs(host.peers) do call(peer, host) end
  end
end

local function push(host, event)
  host.last = host.last + 1
  host.events[host.last] = event
end

local function clear(peer)
  peer.now, peer.id, peer.seat, peer.near, peer.held, peer.echo = 'disconnected', 0, nil, nil, {}, nil
  peer.sent, peer.got, peer.rtt, peer.lastRtt = 0, 0, 500, 500
  peer.loose, peer.measured = {}, nil
end

local function number(value) return pack('string', '<I4', (tonumber(value) or 0) % 2 ^ 32) end

local arrive
-- A count tells the other side whether a packet that had to arrive is missing.
local function post(peer, kind, a, data, sure)
  local function count()
    peer.sent = peer.sent + 1
    return peer.sent
  end
  if peer.near then
    arrive[kind]({ near = true, a = a, b = peer.role, part = 1, parts = 1, data = data }, peer.id, sure and count() or 0)
    return true
  end
  return wire.send(kind, peer.seat or wire.ALL, peer.id, a, peer.role, data, sure and count or nil, kind < SURE)
end

-- The place stays taken until the game has read the event, as in ENet.
local function ended(peer, code)
  if peer.now == 'zombie' or peer.now == 'disconnected' then return end
  peer.now = 'zombie'
  push(peer.host, { type = 'disconnect', peer = peer, data = code or 0 })
end

local function goodbye(peer, code)
  if peer.role == FROM_SERVER then
    local over, time = peer.host.over, wire.now()
    for id, since in pairs(over) do
      if time - since > GIVE_UP then over[id] = nil end
    end
    over[peer.id] = time
  end
  if peer.now ~= 'disconnected' and peer.now ~= 'zombie' then post(peer, BYE, 0, number(code)) end
end

local function place(host)
  for index = 1, host.limit do
    local peer = host.peers[index]
    if not peer then
      peer = setmetatable({ host = host, place = index }, Peer)
      clear(peer)
      host.peers[index] = peer
    end
    if peer.now == 'disconnected' then return peer end
  end
end

local function opened(peer, data)
  -- Games use the text of a peer as its name, so it stays the same when this device enters a room.
  peer.name = wire.address(not peer.near and peer.seat or wire.seat()) .. ':' .. (peer.port or peer.host.port)
  peer.now = 'connected'
  peer.pingAt = 0
  push(peer.host, { type = 'connect', peer = peer, data = data })
end

-- The one end of the talk `id` that lies here: a packet of a client is for a server, and the other way round.
local function find(packet, id)
  local role = packet.b == FROM_CLIENT and FROM_SERVER or FROM_CLIENT
  local found
  each(function(peer)
    if peer.id ~= id or peer.role ~= role or peer.now == 'disconnected' or peer.now == 'zombie' then return end
    if peer.near == packet.near and (peer.seat == packet.from or peer.seat == nil) then found = peer end
  end)
  return found
end

-- Like `find`, and tells a sender whose talk is over here that it is over.
local function known(packet, id)
  local peer = find(packet, id)
  if not peer then
    if packet.from then
      local role = packet.b == FROM_CLIENT and FROM_SERVER or FROM_CLIENT
      wire.send(BYE, packet.from, id, 0, role, number(0), nil, true)
    end
    return
  end
  -- The first word of the server may be lost. What follows says the same.
  if peer.now == 'connecting' then
    peer.seat = packet.from
    opened(peer, 0)
  end
  return peer
end

local function received(peer, channel, data)
  if channel < peer.channels then push(peer.host, { type = 'receive', peer = peer, data = data, channel = channel }) end
end

local function broken(peer)
  goodbye(peer)
  ended(peer)
end

arrive = {
  [CONNECT] = function(packet, id)
    local peer = find(packet, id)
    if not peer then
      local hello, channels = unpack('<I4I2', packet.data)
      for host in pairs(hosts) do
        -- A client asks again until it has an answer. What it asked for a talk that is over here comes too late.
        if host.port == packet.a and host.serves and not host.over[id] then peer = place(host) end
      end
      if not peer then return end
      peer.port, peer.channels = nil, channels
      peer.id, peer.role, peer.seat, peer.near = id, FROM_SERVER, packet.from, packet.near
      opened(peer, hello)
    end
    post(peer, ACCEPT, 0, '')
  end,
  [ACCEPT] = function(packet, id) known(packet, id) end,
  [BYE] = function(packet, id)
    local peer = find(packet, id)
    -- A server that is not the one asked has no say while the game still looks for one.
    if peer and peer.now ~= 'connecting' then ended(peer, (unpack('<I4', packet.data))) end
  end,
  [SURE] = function(packet, id, number)
    local peer = known(packet, id)
    if not peer then return end
    peer.got = peer.got + 1
    -- In order and without a hole, or not at all: the game trusts it.
    if number ~= peer.got then return broken(peer) end
    local data = wire.join(peer.held, packet)
    if data then received(peer, packet.a, data) end
  end,
  [LOOSE] = function(packet, id)
    local peer = known(packet, id)
    if not peer then return end
    local data = wire.join(peer.loose, packet)
    if data then received(peer, packet.a, data) end
  end,
  [PING] = function(packet, id)
    local peer = known(packet, id)
    if not peer then return end
    local _, sent = unpack('<dI4', packet.data)
    if sent ~= peer.got then return broken(peer) end
    post(peer, PONG, 0, packet.data)
  end,
  [PONG] = function(packet, id)
    local peer = find(packet, id)
    if not peer then return end
    local took = math.max(0, math.floor((wire.now() - unpack('<dI4', packet.data)) * 1000 + 0.5))
    peer.rtt = peer.measured and math.floor(peer.rtt * 7 / 8 + took / 8 + 0.5) or took
    peer.lastRtt, peer.measured = took, true
  end,
}
for kind, handle in pairs(arrive) do wire.kinds[kind] = handle end

-- A talk between two devices has no second copy of what was lost, so it ends. One that still looks goes on looking.
wire.onBreak[#wire.onBreak + 1] = function()
  each(function(peer)
    if not peer.near and peer.now ~= 'connecting' then broken(peer) end
  end)
end

local function look(peer)
  peer.askedAt = wire.now()
  for host in pairs(hosts) do
    if host ~= peer.host and host.serves and host.port == peer.port and (peer.wanted == nil or peer.wanted == 'here') then peer.near = true end
  end
  if peer.near or wire.seat() then post(peer, CONNECT, peer.port, number(peer.hello) .. pack('string', '<I2', peer.channels)) end
end

local function tend(peer)
  local time = wire.now()
  if peer.now == 'connecting' then
    if time - peer.since > GIVE_UP then ended(peer)
    elseif time - peer.askedAt > RETRY then look(peer) end
  elseif peer.now == 'connected' then
    if not peer.near and not wire.present(peer.seat) then return ended(peer) end
    if time - peer.pingAt > PING_EVERY then
      peer.pingAt = time
      post(peer, PING, 0, pack('string', '<dI4', time, peer.sent))
    end
  end
end

local function take(host)
  if host.next > host.last then return end
  local event = host.events[host.next]
  host.events[host.next] = nil
  host.next = host.next + 1
  if not event then return take(host) end
  if event.type == 'disconnect' then clear(event.peer) end
  return event
end

-- The time to wait is ignored: waiting would freeze the page.
function Host:service()
  if not self.peers then return end
  wire.pump()
  if self.tended ~= wire.frame() then
    self.tended = wire.frame()
    for index = 1, self.limit do
      if self.peers[index] then tend(self.peers[index]) end
    end
  end
  return take(self)
end
function Host:check_events() return take(self) end

function Host:connect(address, channels, data)
  local name, port = tostring(address):match('^(.*):(%d+)$')
  if not name then error('enet: failed to parse address', 2) end
  local peer = place(self)
  if not peer then error('Failed to create peer', 2) end
  clear(peer)
  peer.name = nil
  peer.now, peer.role, peer.id = 'connecting', FROM_CLIENT, wire.id()
  peer.port, peer.hello, peer.wanted, peer.since = tonumber(port) % 65536, data or 0, wire.find(name), wire.now()
  peer.channels = math.max(1, math.min(255, tonumber(channels) or 1))
  -- Any other address is the game's own server somewhere. Here that is whoever in the room serves.
  if type(peer.wanted) == 'number' then peer.seat = peer.wanted end
  look(peer)
  return peer
end

function Host:broadcast(data, channel, flag)
  for _, peer in pairs(self.peers) do
    if peer.now == 'connected' then peer:send(data, channel, flag) end
  end
end
function Host:flush() wire.flush() end
function Host:get_peer(index)
  if index < 1 or index > self.limit then error('Invalid peer index', 2) end
  if not self.peers[index] then
    self.peers[index] = setmetatable({ host = self, place = index }, Peer)
    clear(self.peers[index])
  end
  return self.peers[index]
end
function Host:peer_count() return self.limit end
function Host:get_socket_address() return wire.address(wire.seat()) .. ':' .. self.port end
Host.socket_get_address = Host.get_socket_address
function Host:destroy()
  for _, peer in pairs(self.peers) do peer:reset() end
  hosts[self] = nil
  self.peers, self.events, self.next, self.last = {}, {}, 1, 0
end
function Host:service_time() return math.floor(wire.now() * 1000) end
function Host:total_sent_data() return 0 end
function Host:total_received_data() return 0 end
-- The room does these by itself.
for _, name in ipairs({ 'compress_with_range_coder', 'bandwidth_limit', 'channel_limit' }) do
  Host[name] = function() return true end
end
Host.__tostring = function(host) return 'enet_host: ' .. host.port end

local sure = { reliable = true, unreliable = false, unsequenced = false }
function Peer:send(data, channel, flag)
  local must = sure[flag or 'reliable']
  if must == nil then error('Unknown packet flag: ' .. tostring(flag), 2) end
  channel = channel or 0
  if self.now ~= 'connected' or channel < 0 or channel >= self.channels then return -1 end
  if post(self, must and SURE or LOOSE, channel, tostring(data), must) then return 0 end
  -- The engine's games do not look at the answer, and what comes next would have a hole before it.
  if must then broken(self) end
  return -1
end
function Peer:receive()
  local host = self.host
  for index = host.next, host.last do
    local event = host.events[index]
    if event and event.peer == self and event.type == 'receive' then
      host.events[index] = false
      return event.data, event.channel
    end
  end
end
function Peer:disconnect(code)
  goodbye(self, code)
  -- The code is for the other side.
  ended(self)
end
Peer.disconnect_later = Peer.disconnect
function Peer:disconnect_now(code)
  goodbye(self, code)
  for index = self.host.next, self.host.last do
    local event = self.host.events[index]
    if event and event.peer == self then self.host.events[index] = false end
  end
  clear(self)
end
function Peer:reset() self:disconnect_now() end
function Peer:index() return self.place end
function Peer:state() return self.now end
function Peer:connect_id() return self.id end
function Peer:round_trip_time(value)
  if value then self.rtt = value end
  return self.rtt
end
function Peer:last_round_trip_time(value)
  if value then self.lastRtt = value end
  return self.lastRtt
end
function Peer:timeout() return 32, 5000, 30000 end
for _, name in ipairs({ 'ping', 'ping_interval', 'throttle_configure' }) do Peer[name] = function() end end
Peer.__tostring = function(peer)
  return peer.name or wire.address(peer.seat or wire.seat()) .. ':' .. (peer.port or peer.host.port)
end

local function create(address, limit)
  local port = 0
  if address then
    local given = tostring(address):match(':([%d*]+)$')
    if not given then error('enet: failed to parse address', 3) end
    port = tonumber(given) or 0
  end
  wire.pump()
  if port > 0 then
    -- Two servers in one room would each have half of the players.
    if wire.seat() and wire.seat() ~= wire.leader() then return nil, 'enet: only the first player of the room can host' end
    for _ = 1, 2 do
      local taken = false
      for host in pairs(hosts) do taken = taken or host.port == port end
      if not taken then break end
      collectgarbage()
    end
    for host in pairs(hosts) do
      if host.port == port then return nil, 'enet: failed to create host (already listening?)' end
    end
  end
  local host = { port = port, serves = port > 0, limit = limit or 64, peers = {}, events = {}, next = 1, last = 0, over = {} }
  hosts[setmetatable(host, Host)] = true
  return host
end

return { host_create = create, linked_version = function() return '1.3.17' end }
