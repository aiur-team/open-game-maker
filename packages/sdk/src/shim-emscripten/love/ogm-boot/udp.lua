-- `socket.udp` for a game whose code stays as it is. The rest of LuaSocket is the engine's own.
local wire = require('ogm-boot.wire')
local PACKET = 20
local MAX_BYTES, MAX_WAITING = 65507, 2000

local Socket = {}
Socket.__index = Socket
Socket.__tostring = function() return 'udp{ogm}' end
-- Weak, as LuaSocket closes a socket that the game forgot.
local sockets = setmetatable({}, { __mode = 'k' })

local function bound(port)
  for socket in pairs(sockets) do
    if socket.port == port then return socket end
  end
end

-- An address outside the room is the game's own server somewhere, and so is this device when nothing here listens. In
-- the room that is the first player. Asked anew each time, because the room may come after the socket.
local function resolve(address, port, asking)
  local found = wire.find(address)
  local own = bound(port)
  if found == 'here' and own and own ~= asking then return 'here' end
  if found == nil or found == 'here' then found = wire.leader() end
  return (found == nil or found == wire.seat()) and 'here' or found
end

-- `from` is a seat, or nil for this device.
local function arrive(from, fromPort, port, data)
  local socket = bound(port)
  if not socket or socket.last - socket.next >= MAX_WAITING then return end
  if socket.peer and (resolve(socket.peer, socket.peerPort, socket) ~= (from or 'here') or socket.peerPort ~= fromPort) then
    return
  end
  socket.last = socket.last + 1
  socket.waiting[socket.last] = { data = data, from = from, port = fromPort }
end

local held = {}
wire.kinds[PACKET] = function(packet, port)
  held[packet.from] = held[packet.from] or {}
  local data = wire.join(held[packet.from], packet)
  if data then arrive(packet.from, packet.a, port, data) end
end

local function bind(socket)
  if socket.port then return end
  local port = 49152
  while bound(port) do port = port + 1 end
  socket.port = port
end

local function deliver(socket, data, to, port)
  if #data > MAX_BYTES then return nil, 'message too long' end
  if not port or port < 1 or port > 65535 then return nil, 'refused' end
  bind(socket)
  if to == 'here' or to == 'all' then arrive(nil, socket.port, port, data) end
  -- As on any network, nobody hears whether it arrived.
  if to ~= 'here' and wire.seat() then
    wire.send(PACKET, to == 'all' and wire.ALL or to, port, socket.port, 0, data)
  end
  return #data
end

function Socket:setsockname(_, port)
  port = tonumber(port)
  if not port or port == 0 then
    bind(self)
    return 1
  end
  if port < 1 or port > 65535 then return nil, 'invalid port' end
  if bound(port) and bound(port) ~= self then collectgarbage() end
  if bound(port) and bound(port) ~= self then return nil, 'address already in use' end
  self.port = port
  return 1
end
function Socket:setpeername(address, port)
  if address == '*' then
    self.peer, self.peerPort = nil, nil
    return 1
  end
  wire.pump()
  bind(self)
  self.peer, self.peerPort = address, tonumber(port)
  return 1
end
function Socket:send(data)
  if not self.peer then return nil, 'refused' end
  return deliver(self, data, resolve(self.peer, self.peerPort, self), self.peerPort)
end
function Socket:sendto(data, address, port)
  wire.pump()
  return deliver(self, data, resolve(address, tonumber(port), self), tonumber(port))
end
-- Never waits, whatever `settimeout` said: waiting would freeze the page.
local function take(socket, size)
  if socket.closed then return nil, 'closed' end
  wire.pump()
  if socket.next > socket.last then return nil, 'timeout' end
  local packet = socket.waiting[socket.next]
  socket.waiting[socket.next] = nil
  socket.next = socket.next + 1
  return size and packet.data:sub(1, size) or packet.data, packet
end
function Socket:receive(size)
  local data, packet = take(self, size)
  if not data then return nil, packet end
  return data
end
function Socket:receivefrom(size)
  local data, packet = take(self, size)
  if not data then return nil, packet end
  return data, wire.address(packet.from or wire.seat()), packet.port
end
function Socket:getsockname()
  bind(self)
  return wire.address(wire.seat()), self.port
end
function Socket:getpeername()
  if not self.peer then return nil, 'not connected' end
  local peer = resolve(self.peer, self.peerPort, self)
  return wire.address(type(peer) == 'number' and peer or wire.seat()), self.peerPort
end
function Socket:close()
  sockets[self] = nil
  self.closed, self.port, self.waiting, self.next, self.last = true, nil, {}, 1, 0
  return 1
end
function Socket:settimeout() return 1 end
function Socket:setoption() return 1 end
function Socket:getoption() return true end

local function create()
  local socket = setmetatable({ waiting = {}, next = 1, last = 0 }, Socket)
  sockets[socket] = true
  return socket
end

-- The engine's `select` knows only its own sockets.
return function(socket)
  local select = socket.select
  socket.udp, socket.udp4, socket.udp6 = create, create, create
  function socket.select(readers, writers, timeout)
    local ready, others = { {}, {} }, { {}, {} }
    wire.pump()
    for side, list in ipairs({ readers or {}, writers or {} }) do
      for _, item in ipairs(list) do
        local ours = getmetatable(item) == Socket
        local into = ours and ready or others
        if not ours or side == 2 or item.next <= item.last then table.insert(into[side], item) end
      end
    end
    if #others[1] + #others[2] > 0 then
      local found = { select(others[1], others[2], 0) }
      for side = 1, 2 do
        for _, item in ipairs(found[side]) do table.insert(ready[side], item) end
      end
    end
    for side = 1, 2 do
      for index, item in ipairs(ready[side]) do ready[side][item] = index end
    end
    if #ready[1] + #ready[2] == 0 then return ready[1], ready[2], 'timeout' end
    return ready[1], ready[2]
  end
  return socket
end
