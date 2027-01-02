-- Carries the packets of `enet` and `socket.udp` through the room (`love.ogm.online`), which takes only 30 texts a second.
-- So the packets of a moment share one envelope, and everybody finds his own in it. Kept before the game loads.
local online = love.ogm and love.ogm.online or {}
require('love.data')
require('love.math')
require('love.timer')
local pack, unpack = love.data.pack, love.data.unpack
local encode, decode = love.data.encode, love.data.decode
local now = love.timer.getTime
local receive, send = online.receive or function() return {} end, online.send or function() end

local wire = { ALL = 255, now = now, kinds = {} }
local MARK = 'ogm-net1,'
-- Base64 of this many bytes fits one text of the room (16,384 bytes).
local ENVELOPE = 12200
local PART = 11000
local MAX_PARTS = 3000
-- Under the room's 30, so a game can still send a text of its own. A few may follow each other at once.
local PER_SECOND, BURST = 27, 4
-- What may be lost is not worth sending any more after this long in the queue.
local STALE = 0.25
-- More waiting than this never gets through in time.
local MAX_WAITING = 8 * 1024 * 1024

local queue, first, last, waiting = {}, 1, 0, 0
local latest = {}
local tokens, filled = BURST, now()
local frame, pumped = 0, -1
local texts = {}
local state
-- Called when messages may have been lost: another match, another seat, a break, or no room any more.
wire.onBreak = {}

-- Not the game's own random numbers, whose order it may rely on.
local random = love.math.newRandomGenerator(os.time(), math.floor(now() * 1000000))
function wire.id() return random:random(1, 2 ^ 31 - 1) end

function wire.seat() return online.room and online.room.seat end
function wire.leader() return online.room and online.room.first end
function wire.present(seat)
  for _, other in ipairs(online.room and online.room.seats or {}) do
    if other.seat == seat then return true end
  end
  return false
end

local function enqueue(entry)
  last = last + 1
  queue[last] = entry
  waiting = waiting + #entry.data
end

-- The same bytes for several players travel once, unless that would change the order for one of them.
local function shared(entry, to)
  local key = table.concat({ entry.kind, entry.a, entry.b, entry.part, entry.parts, entry.data }, ',')
  local index = latest[key]
  local found = index and index >= first and queue[index]
  if found and index > math.max(latest[to.seat] or 0, latest[wire.ALL] or 0) and #found.to < 200 then
    found.to[#found.to + 1] = to
    found.at = entry.at
  else
    enqueue(entry)
    index = last
    latest[key] = index
    entry.key = key
  end
  latest[to.seat] = index
end

-- `to` is a seat or ALL, `id` what it is for there. `count` gives each part of a packet that must arrive its number. Without it a
-- packet that waited for long is dropped, unless `keep` says that it is still worth sending.
-- Returns false when so much waits that the packet was not taken.
function wire.send(kind, to, id, a, b, data, count, keep)
  if waiting + #data > MAX_WAITING or #data > PART * MAX_PARTS then return false end
  local parts = math.max(1, math.ceil(#data / PART))
  for part = 1, parts do
    local entry = { kind = kind, a = a, b = b, part = part, parts = parts, at = now(), sure = keep or count ~= nil }
    entry.data = parts == 1 and data or data:sub((part - 1) * PART + 1, part * PART)
    local target = { seat = to, id = id, number = count and count() or 0 }
    entry.to = { target }
    shared(entry, target)
  end
  return true
end

local function write(entry)
  local out = { pack('string', '<BB', entry.kind, #entry.to) }
  for _, to in ipairs(entry.to) do out[#out + 1] = pack('string', '<BI4I4', to.seat, to.id, to.number) end
  out[#out + 1] = pack('string', '<I2I2I2I2s4', entry.a, entry.b, entry.part, entry.parts, entry.data)
  return table.concat(out)
end

-- The next envelope, and the one seat it is for; nil for several.
local function envelope()
  local out, size, seat, mixed = {}, 0, nil, false
  while first <= last do
    local entry = queue[first]
    local old = not entry.sure and now() - entry.at > STALE
    local bytes = old and '' or write(entry)
    if size > 0 and size + #bytes > ENVELOPE then break end
    if not old then
      out[#out + 1] = bytes
      size = size + #bytes
      for _, to in ipairs(entry.to) do
        mixed = mixed or to.seat == wire.ALL or (seat and seat ~= to.seat)
        seat = to.seat
      end
    end
    waiting = waiting - #entry.data
    if latest[entry.key] == first then latest[entry.key] = nil end
    queue[first] = nil
    first = first + 1
  end
  if first > last then latest = {} end
  return table.concat(out), not mixed and seat or nil
end

function wire.flush()
  local time = now()
  tokens = math.min(BURST, tokens + (time - filled) * PER_SECOND)
  filled = time
  while first <= last and tokens >= 1 do
    local bytes, seat = envelope()
    if bytes ~= '' then
      tokens = tokens - 1
      send(MARK .. encode('string', 'base64', bytes), seat)
    end
  end
end

local function open(from, text)
  local bytes = decode('string', 'base64', text:sub(#MARK + 1))
  local mine, at = wire.seat(), 1
  while at <= #bytes do
    local kind, count, packet
    kind, count, at = unpack('<BB', bytes, at)
    local targets = {}
    for _ = 1, count do
      local seat, id, number
      seat, id, number, at = unpack('<BI4I4', bytes, at)
      if seat == mine or seat == wire.ALL then targets[#targets + 1] = { id = id, number = number } end
    end
    packet = { from = from }
    packet.a, packet.b, packet.part, packet.parts, packet.data, at = unpack('<I2I2I2I2s4', bytes, at)
    local handle = wire.kinds[kind]
    for _, target in ipairs(handle and targets or {}) do handle(packet, target.id, target.number) end
  end
end

local function pump()
  pumped = frame
  local messages = receive()
  local room = online.room
  local next = room and table.concat({ tostring(room.seat), tostring(room.match), room.missed }, ',')
  if next ~= state then
    state = next
    queue, first, last, waiting, latest = {}, 1, 0, 0, {}
    for _, broken in ipairs(wire.onBreak) do broken() end
  end
  for _, message in ipairs(messages) do
    if message.text:sub(1, #MARK) ~= MARK then
      texts[#texts + 1] = message
    else
      -- Another player's device wrote it, so it may be anything.
      local ok, why = pcall(open, message.from, message.text)
      if not ok then print('OGM: a packet of the room could not be read: ' .. tostring(why)) end
    end
  end
end

-- Messages reach the page only between two frames, so asking once in each is enough.
function wire.pump()
  if pumped ~= frame then pump() end
end
function wire.frame() return frame end
function wire.nextFrame()
  frame = frame + 1
  wire.flush()
end

-- Joins the parts of a packet. Returns it once it is whole. `held` keeps what came so far.
function wire.join(held, packet)
  if packet.parts == 1 then return packet.data end
  if packet.part == 1 then held.parts, held.total = {}, packet.parts end
  if not held.parts or packet.parts ~= held.total or packet.parts > MAX_PARTS or packet.part ~= #held.parts + 1 then
    held.parts = nil
    return
  end
  held.parts[packet.part] = packet.data
  if packet.part < packet.parts then return end
  local whole = table.concat(held.parts)
  held.parts = nil
  return whole
end

-- Every player has an invented address, so a game can tell them apart and show one.
function wire.address(seat) return seat and '10.0.0.' .. (seat + 1) or '127.0.0.1' end
-- A seat, 'here' for this device, 'all', or nil for an address outside the room.
function wire.find(address)
  address = tostring(address)
  if address == 'localhost' or address == '0.0.0.0' or address == '::1' or address:match('^127%.') then return 'here' end
  if address:match('%.255$') then return 'all' end
  local number = tonumber(address:match('^10%.0%.0%.(%d+)$'))
  if not number or number < 1 or number > 254 then return end
  return number - 1 == wire.seat() and 'here' or number - 1
end

-- A game may use the room directly as well. It gets only its own texts.
function online.receive()
  pump()
  local own = texts
  texts = {}
  return own
end
function online.send(...)
  tokens = tokens - 1
  return send(...)
end

return wire
