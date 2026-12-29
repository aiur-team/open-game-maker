-- The game's side of a room (`love.ogm.online`): who is in it, and the messages of the other players' games.
-- Kept before the game loads, so nothing the game replaces reaches these.
local open, remove, loadstring, setfenv, pcall = io.open, os.remove, loadstring, setfenv, pcall
local openURL = require('ogm-boot.guards').openURL

local online = {}
love.ogm.online = online
if not openURL then return end

local function ask(...) openURL('ogm-online:' .. table.concat({ ... }, ',')) end

-- `online.room` is nil outside a room. Returns what arrived since the last call, in order: `{ from = seat, text = text }`.
function online.receive()
  ask('receive')
  local file = open('/ogm-online', 'rb')
  if not file then return {} end
  local text = file:read('*a')
  file:close()
  remove('/ogm-online')
  -- A table of quoted data that the shim wrote.
  local chunk = loadstring('return ' .. text, 'ogm-online')
  local ok, message = pcall(setfenv(chunk or function() end, {}))
  if not (ok and message) then
    print('OGM: a message of the room could not be read')
    return {}
  end
  online.room = message.room
  return message.messages
end

-- In order and without loss while the connection holds; at most 30 a second. Without a seat it goes to everybody else.
function online.send(text, seat) ask('send', seat or '*', text) end
-- The room starts a match once everybody is ready and the first of them asks for it.
function online.ready(on) ask('ready', on and '1' or '0') end
function online.start() ask('start') end
function online.finish() ask('finish') end
function online.leave() ask('leave') end
-- Opens the page of OGM's menu where the player invites friends or joins their room.
function online.invite() ask('invite') end
