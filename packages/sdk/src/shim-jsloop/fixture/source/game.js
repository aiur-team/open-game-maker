/* global AudioContext, URLSearchParams, document, localStorage, navigator, performance, requestAnimationFrame, setInterval, setTimeout, window */
const canvas = document.querySelector('#game');
const field = canvas.getContext('2d');
const hud = document.querySelector('#hud').getContext('2d');
const stats = {
  frames: 0,
  intervals: 0,
  timeouts: 0,
  lastFrame: 0,
  lastDelta: 0,
  maxDelta: 0,
  timeoutScheduledAt: 0,
  timeoutFiredAt: 0,
  keyDown: 0,
  keyUp: 0,
  turns: 0,
  nativePauses: 0,
  physicalPads: navigator.getGamepads().length,
  launches: 0,
  audio: undefined,
  activationAtLaunch: undefined,
};
globalThis.__signalDrift = stats;
const stored = new URLSearchParams(window.location.search).has('storage');
const saveKeys = ['signal.setting', 'signal.best', 'signal.loadout'];
if (stored) stats.restored = Object.fromEntries(saveKeys.map((key) => [key, localStorage.getItem(key)]));
let position = 240;
let direction = 0;
let speed = 0;
let points = 0;
let tone;

function nativePause(event) {
  return event.code === 'Escape';
}
window.addEventListener('keydown', (event) => {
  if (nativePause(event)) stats.nativePauses++;
  if (event.code === 'Space') launch();
  if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
    stats.keyDown++;
    direction = event.code === 'ArrowLeft' ? -1 : 1;
    stats.turns++;
  }
});
window.addEventListener('keyup', (event) => {
  if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
    stats.keyUp++;
    direction = 0;
  }
});

function launch(saveSettings = false) {
  if (stats.launches++) return;
  stats.activationAtLaunch = navigator.userActivation?.hasBeenActive;
  canvas.focus();
  speed = 68;
  if (stored && saveSettings) for (const key of saveKeys) localStorage.setItem(key, `launched:${key}`);
  const ctx = new AudioContext();
  stats.audio = ctx;
  const synth = ctx.createOscillator();
  tone = ctx.createGain();
  tone.gain.value = 0.02;
  synth.frequency.value = 196;
  synth.connect(tone);
  tone.connect(ctx.destination);
  synth.start();
  void ctx.resume();
  stats.timeoutScheduledAt = performance.now();
  setTimeout(() => {
    stats.timeouts++;
    stats.timeoutFiredAt = performance.now();
  }, 200);
}
canvas.addEventListener('pointerdown', () => launch(true));
setInterval(() => {
  stats.intervals++;
}, 75);

function draw(time) {
  field.fillStyle = '#101b2d';
  field.fillRect(0, 0, 480, 270);
  for (let star = 0; star < 18; star++) {
    field.fillStyle = star % 3 === 0 ? '#7de8d0' : '#355674';
    field.beginPath();
    field.arc((star * 71 + 13) % 480, (star * 33 + (time * speed) / 1000) % 270, 2.5, 0, Math.PI * 2);
    field.fill();
  }
  field.strokeStyle = '#74d5e8';
  field.lineWidth = 3;
  field.beginPath();
  field.moveTo(position, 176);
  field.lineTo(position - 14, 205);
  field.lineTo(position, 198);
  field.lineTo(position + 14, 205);
  field.closePath();
  field.stroke();
  hud.clearRect(0, 0, 480, 270);
  hud.font = 'bold 26px system-ui';
  hud.fillStyle = '#e7f4f6';
  hud.fillText('Signal Drift', 24, 44);
  hud.font = '16px system-ui';
  hud.fillStyle = '#99b6cc';
  hud.fillText(speed ? `Signal ${points}` : 'Tap to launch · steer with ← and →', 24, 70);
}

function render(time) {
  stats.lastDelta = stats.frames ? time - stats.lastFrame : 0;
  stats.maxDelta = Math.max(stats.maxDelta, stats.lastDelta);
  stats.lastFrame = time;
  stats.frames++;
  position = Math.min(460, Math.max(20, position + direction * stats.lastDelta * 0.14));
  points = Math.floor((time * speed) / 10000);
  draw(time);
  requestAnimationFrame(render);
}
requestAnimationFrame(render);
