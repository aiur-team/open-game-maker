/* global WebAssembly, fetch, AudioContext, parent, performance, window, location, URL */
export default async function factory(options) {
  const { instance } = await WebAssembly.instantiateStreaming(await fetch(options.locateFile('fixture.wasm')));
  const dirs = new Set(['/', '/ogm-save']);
  const files = new Map();
  const path = '/ogm-save/checkpoint.dat';
  const FS = {
    lstat(path) {
      if (dirs.has(path)) return { mode: 1, size: 0 };
      if (files.has(path)) return { mode: 2, size: files.get(path).length };
      throw Object.assign(new Error('missing'), { errno: 44 });
    },
    isFile: (mode) => mode === 2,
    isDir: (mode) => mode === 1,
    mkdir: (path) => dirs.add(path),
    rmdir: (path) => dirs.delete(path),
    readFile: (path) => new Uint8Array(files.get(path)),
    writeFile: (path, bytes) => files.set(path, new Uint8Array(bytes)),
    unlink: (path) => files.delete(path),
  };
  const canvas = options.canvas;
  const ctx = canvas.getContext('2d');
  const audio = new AudioContext();
  const gainNode = audio.createGain();
  gainNode.connect(audio.destination);
  let paused = false,
    audioPaused = false,
    held = false,
    registered = false;
  let audioTicks = 0,
    inputDowns = 0,
    inputUps = 0,
    renders = 0;
  function read() {
    return {
      gameTicks: instance.exports.ticks(),
      renderedFrames: renders,
      audioTicks,
      inputDowns,
      inputUps,
      held,
      nativeInputs: 0,
      nativePauses: 0,
      gain: gainNode.gain.value,
      registrations: Number(registered),
    };
  }
  function send(kind, value) {
    parent.postMessage({ kind, value, time: performance.timeOrigin + performance.now() }, '*');
  }
  function tick() {
    if (paused || !registered) return;
    instance.exports.tick();
    ctx.fillStyle = '#30a089';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (!audioPaused) {
      const tone = audio.createBuffer(1, 128, audio.sampleRate);
      const samples = tone.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = 0.01 * Math.sin(i / 12);
      const source = audio.createBufferSource();
      source.buffer = tone;
      source.connect(gainNode);
      source.addEventListener('ended', () => source.disconnect(), { once: true });
      source.start();
      audioTicks++;
    }
    renders++;
    if (renders === 1) {
      send('render', renders);
      options.ogmSaveCheckpoint();
    }
    options.ogmFramePresented();
  }
  function advance(event) {
    for (let i = 0; i < event.detail; i++) tick();
  }
  return {
    FS,
    callMain() {
      registered = true;
      globalThis.addEventListener('synthetic-engine-opportunity', advance);
      globalThis.ogmEmscriptenFixtureProbe = read;
      send('engine-read', { bytes: [...(files.get(path) || [])], opaque: window.origin === 'null' });
      if (new URL(location.href).searchParams.has('checkpointOnStart')) {
        FS.writeFile(path, Uint8Array.of(64, 15, 8));
        options.ogmSaveCheckpoint();
      }
      return 0;
    },
    _ogm_emscripten_configure() {},
    _ogm_emscripten_audio_backend() {
      return 0;
    },
    _ogm_emscripten_audio(gain, suspended) {
      gainNode.gain.value = gain;
      if (audioPaused !== Boolean(suspended)) {
        audioPaused = Boolean(suspended);
        void (audioPaused ? audio.suspend() : audio.resume()).catch(() => {});
      }
    },
    _ogm_emscripten_resize() {},
    _ogm_emscripten_pause(value) {
      paused = Boolean(value);
    },
    _ogm_emscripten_dispose() {
      registered = false;
      globalThis.removeEventListener('synthetic-engine-opportunity', advance);
      gainNode.disconnect();
      void audio.close();
    },
    _ogm_sdl_pad_button() {},
    _ogm_sdl_pad_axis() {},
    _ogm_sdl_key(_scan, _key, down) {
      held = Boolean(down);
      if (held) inputDowns++;
      else inputUps++;
    },
  };
}
