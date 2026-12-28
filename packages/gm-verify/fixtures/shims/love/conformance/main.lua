-- SPDX-License-Identifier: CC0-1.0
-- Original synthetic LÖVE conformance fixture. All media is generated here.

local gameTicks, renderedFrames, audioTicks = 0, 0, 0
local inputDowns, inputUps, nativeInputs, nativePauses = 0, 0, 0, 0
local held = false
local resumeTime
local resumeSamples, resumeDeltaMicros, resumeElapsedMicros = 0, 0, 0
local image, tone

local function writeCounters()
  local counters = table.concat({
    gameTicks, renderedFrames, audioTicks, inputDowns, inputUps,
    nativeInputs, nativePauses, held and 1 or 0,
    resumeSamples, resumeDeltaMicros, resumeElapsedMicros
  }, ' ')
  assert(love.filesystem.write('counters.txt', counters))
end

local function generateImage()
  local pixels = love.image.newImageData(8, 8)
  for y = 0, 7 do
    for x = 0, 7 do
      if x < 4 then
        pixels:setPixel(x, y, 0.9, 0.2, 0.1, 1)
      else
        pixels:setPixel(x, y, 0.1, 0.6, 0.9, 1)
      end
    end
  end
  local result = love.graphics.newImage(pixels)
  result:setFilter('nearest', 'nearest')
  return result
end

local function generateTone()
  local sampleRate = 22050
  local samples = love.sound.newSoundData(sampleRate / 10, sampleRate, 16, 1)
  for index = 0, samples:getSampleCount() - 1 do
    samples:setSample(index, math.sin(2 * math.pi * 440 * index / sampleRate) * 0.15)
  end
  local source = love.audio.newSource(samples, 'static')
  source:setLooping(true)
  return source
end

-- Lua's debug library reaches a local a game's functions share, which `love.ogm.set` relies on (#4431).
local speed = 5
local function walk() return speed end
local function run() return speed * 2 end

local function probeUpvalue()
  if not (debug and debug.getupvalue and debug.setupvalue) then return print('ogm-upvalue:missing') end
  local index = 1
  while debug.getupvalue(walk, index) ~= 'speed' do index = index + 1 end
  debug.setupvalue(walk, index, 7)
  print('ogm-upvalue:' .. walk() .. ':' .. run())
  debug.setupvalue(walk, index, 5)
end

if love.ogm then
  love.ogm.onDesign(function(design) love.ogm.set(walk, 'speed', design['player.speed']) end)
end

function love.load()
  probeUpvalue()
  local checkpoint = love.filesystem.read('checkpoint.dat')
  love.system.openURL('fixture:engine-read:' .. (checkpoint or 'none'))
  assert(love.filesystem.write('checkpoint.dat', checkpoint or 'fixture-checkpoint'))
  image = generateImage()
  tone = generateTone()
  tone:play()
  writeCounters()
end

function love.update(dt)
  gameTicks = gameTicks + 1
  if resumeTime then
    resumeSamples = resumeSamples + 1
    resumeDeltaMicros = math.floor(dt * 1000000 + 0.5)
    resumeElapsedMicros = math.floor((love.timer.getTime() - resumeTime) * 1000000 + 0.5)
    resumeTime = nil
  end
  if tone:isPlaying() then audioTicks = audioTicks + 1 end
  writeCounters()
end

function love.draw()
  local width, height = love.graphics.getDimensions()
  love.graphics.clear(0.9, 0.2, 0.1, 1)
  love.graphics.setColor(0.1, 0.6, 0.9)
  love.graphics.rectangle('fill', width / 2, 0, width / 2, height)
  love.graphics.flushBatch()
  love.graphics.setColor(1, 1, 1)
  love.graphics.draw(image, 0, 0, 4, 4)
  love.graphics.flushBatch()
  -- The first-frame observer samples every eighth WebGL draw. Submit visible
  -- geometry separately so it can detect content on the initial game frame.
  for column = 0, 7 do
    love.graphics.setColor(0.1, 0.1, 0.1)
    love.graphics.rectangle('fill', 8 + column * 18, 8, 10, 12)
    love.graphics.flushBatch()
  end
  renderedFrames = renderedFrames + 1
  writeCounters()
  if renderedFrames == 1 then love.system.openURL('fixture:render') end
end

function love.keypressed(key, _, isRepeat)
  if isRepeat then return end
  if key == 'space' then
    held = true
    inputDowns = inputDowns + 1
  elseif key == 'escape' then
    nativePauses = nativePauses + 1
  else
    nativeInputs = nativeInputs + 1
  end
  writeCounters()
end

function love.keyreleased(key)
  if key == 'space' then
    held = false
    inputUps = inputUps + 1
    writeCounters()
  end
end

function love.joystickpressed()
  nativeInputs = nativeInputs + 1
  writeCounters()
end

function love.gamepadpressed(_, button)
  if button == 'start' then
    nativePauses = nativePauses + 1
  else
    nativeInputs = nativeInputs + 1
  end
  writeCounters()
end

function love.joystickaxis(_, _, value)
  if math.abs(value) > 0.2 then
    nativeInputs = nativeInputs + 1
    writeCounters()
  end
end

love.gamepadaxis = love.joystickaxis

function love.focus(focused)
  if not focused then
    held = false
    resumeTime = nil
    writeCounters()
  else
    resumeTime = love.timer.getTime()
  end
end

function love.quit()
  held = false
  if tone then tone:stop() end
  writeCounters()
end
