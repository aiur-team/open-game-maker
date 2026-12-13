function tick(t) {
  if (t === 60) ogm.audio.music('long.mp3', { fade: 0 });
  if (t >= 60 && ogm.audio.stats().streams !== 1) {
    throw new Error('stream closed during playback');
  }
  if (t === 10859 && ogm.audio.currentTime < 180.9) throw new Error('audio clock stalled');
}
