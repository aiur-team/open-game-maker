ogm.audio.music('tone-10s.mp3', { loop: [1, 2], fade: 0 });

function tick(t) {
  if (t === 210) ogm.audio.music('tone-10s.mp3', { loop: [1, 2], fade: 0, skipIntro: true });
}
