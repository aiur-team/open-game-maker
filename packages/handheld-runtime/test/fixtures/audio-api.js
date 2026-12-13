const audio = ogm.audio;
const assert = (ok, message) => {
  if (!ok) throw new Error(message);
};

async function load() {
  assert(audio.hz === 22050 && audio.currentTime === 0, 'initial clock');
  await audio.load('tone', './tone-10s.mp3');
  assert(audio.stats().sfxBytes === 441000, 'gapless tagged length');
  await audio.load('untagged', 'untagged.mp3');
  assert(audio.stats().sfxBytes === 884520, 'untrimmed MPEG-2 frames');
  const hit = audio.play('tone', { bus: 'voice' });
  assert(hit > 0, 'loaded voice');
  audio.loadPcm('tone', new Float32Array(1), 44100);
  assert(audio.stats().voices === 1, 'replacement must retain playing voice');
  audio.stop(hit);
  assert(audio.stats().sfxBytes === 443522, 'retired sample released');

  const pad = new Float32Array(1820000);
  audio.loadPcm('pad', pad, 44100);
  const bytes = audio.stats().sfxBytes;
  assert(bytes === 4083522, 'below budget');
  try {
    await audio.load('overflow', 'tone-10s.mp3');
    throw new Error('MP3 overflow accepted');
  } catch (error) {
    assert(error instanceof RangeError && error.name === 'AudioBudgetError', 'named budget error');
    assert(/overflow/.test(error.message) && /4\.00 MB/.test(error.message), error.message);
  }
  try {
    audio.loadPcm('pad', new Float32Array(2000000), 44100);
    throw new Error('replacement overflow accepted');
  } catch (error) {
    assert(error.name === 'AudioBudgetError', 'named PCM budget error');
  }
  assert(audio.stats().sfxBytes === bytes && audio.play('overflow') === 0, 'budget rollback');
  audio.loadPcm('recovered', new Float32Array([0, 1, -1, NaN]).subarray(1), 22050);
  assert(audio.stats().sfxBytes === bytes + 6, 'subarray load after failure');

  for (const path of ['../tone-10s.mp3', '/dev/zero', 'untrusted.mp3', 'https://example.test/a.mp3']) {
    try {
      await audio.load('unsafe', path);
      throw new Error('unsafe file accepted');
    } catch (error) {
      assert(error instanceof TypeError, String(error));
    }
  }
  audio.music('tone-10s.mp3', { fade: 0 });
  globalThis.loaded = true;
}
load();

function tick(t) {
  assert(globalThis.loaded, 'load() settled before first tick');
  const frames = Math.floor((t * audio.hz) / 60);
  assert(audio.currentTime === frames / audio.hz, 'tick clock');
  if (t === 60) audio.music('blip.mp3', { fade: 0.5 });
  assert(audio.stats().streams === (t >= 60 && t < 90 ? 2 : 1), 'streams during fade');
  if (t === 90) {
    audio.stopAll();
    assert(audio.stats().streams === 0, 'stop closes music');
  }
}
