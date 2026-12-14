const audio = ogm.audio;
audio.load('blip', 'blip.mp3');
audio.music('tone-10s.mp3', { vol: 0.6, fade: 0 });

function tick(t) {
  if (t === 0) audio.play('blip', { bus: 'voice', pan: -0.75 });
  if (t === 3) audio.play('blip', { rate: 0.6, vol: 0.8 });
  if (t === 5) audio.play('blip', { rate: 1.3, bus: 'amb', pan: 1 });
  if (t === 10) audio.play('blip', { at: 0.25, bus: 'voice', vol: 0.4 });
  if (t === 30) audio.duck(0.25, 0.08);
  if (t === 50) audio.duck(1, 0.12);
  if (t === 75) audio.music('blip.mp3', { fade: 0.35, loop: [0.02, 0.15] });
  if (t === 110) audio.music(null, { fade: 0.1 });
}
