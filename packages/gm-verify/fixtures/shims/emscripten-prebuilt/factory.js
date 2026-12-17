/* global WebAssembly, fetch, AudioContext, parent, performance, window, document */
const savePath = '/ogm-save/checkpoint.dat';
var FixtureFactory = async function (options) {
  const fixtureVersion = 1;
  const { instance } = await WebAssembly.instantiateStreaming(await fetch(options.locateFile('fixture.wasm')));
  const { FS, files } = createFixtureFS();
  const audio = new AudioContext();
  const node = audio.createGain();
  node.gain.value = 0.5;
  node.connect(audio.destination);
  const oscillator = audio.createOscillator();
  oscillator.frequency.value = 440;
  oscillator.connect(node);
  oscillator.start();
  const keyTarget = document.querySelector(options.ogmKeyboardElement);
  if (!keyTarget) throw new Error('Missing private keyboard element');
  const engine = createFixtureEngine({
    instance,
    FS,
    files,
    audio,
    node,
    oscillator,
    keyTarget,
    fixtureVersion,
    draw: createRenderer(options.canvas),
  });
  const pending = new Set();
  let continueRun;
  const module = Object.assign(options, {
    FS,
    addRunDependency(id) {
      pending.add(id);
    },
    removeRunDependency(id) {
      pending.delete(id);
      if (pending.size === 0) continueRun?.();
    },
    pauseMainLoop: engine.pause,
    resumeMainLoop: engine.resume,
    ogmResetFrameTime: engine.reset,
    ogmDispose: engine.dispose,
  });
  const preRun = Array.isArray(options.preRun) ? options.preRun : [options.preRun];
  for (const callback of preRun) callback(module);
  if (pending.size)
    await new Promise((resolve) => {
      continueRun = resolve;
    });
  options.onRuntimeInitialized?.();
  engine.start();
  return module;
};

function fixtureSend(kind, value) {
  parent.postMessage({ kind, value, time: performance.timeOrigin + performance.now() }, '*');
}

function createFixtureEngine({ instance, FS, files, audio, node, oscillator, keyTarget, fixtureVersion, draw }) {
  let paused = false;
  let registered = false;
  let held = false;
  let inputDowns = 0;
  let inputUps = 0;
  let nativeInputs = 0;
  let renderedFrames = 0;
  let audioTicks = 0;
  let realTicks = 0;
  let resets = 0;
  let interval;
  function keyboard(event) {
    if (event.isTrusted) nativeInputs++;
    if (event.code !== 'Space' || event.key !== ' ' || event.keyCode !== 32) return;
    held = event.type === 'keydown';
    if (held) inputDowns++;
    else inputUps++;
  }
  function tick() {
    if (paused || !registered) return;
    instance.exports.tick();
    draw();
    renderedFrames++;
    if (renderedFrames === 1) fixtureSend('render', renderedFrames);
    if (audio.state === 'running') audioTicks++;
  }
  function advance(event) {
    for (let i = 0; i < event.detail; i++) tick();
  }
  const writeSave = (event) => FS.writeFile(savePath, Uint8Array.from(event.detail));
  function read() {
    return {
      gameTicks: instance.exports.ticks(),
      renderedFrames,
      audioTicks,
      inputDowns,
      inputUps,
      held,
      nativeInputs,
      nativePauses: 0,
      gain: audio.destination.gain?.value ?? 0,
      audioState: audio.state,
      gamepads: navigator.getGamepads().length,
      realTicks,
      resets,
      registrations: Number(registered),
      fixtureVersion,
    };
  }
  return {
    start() {
      registered = true;
      keyTarget.addEventListener('keydown', keyboard);
      keyTarget.addEventListener('keyup', keyboard);
      window.addEventListener('synthetic-engine-opportunity', advance);
      window.addEventListener('synthetic-write-save', writeSave);
      interval = setInterval(() => {
        if (!paused && registered) realTicks++;
      }, 25);
      globalThis.ogmEmscriptenFixtureProbe = read;
      fixtureSend('engine-read', {
        bytes: [...(files.get(savePath) || [])],
        payload: [...(files.get('/game.love') || [])],
        opaque: window.origin === 'null',
      });
    },
    pause() {
      paused = true;
    },
    resume() {
      paused = false;
    },
    reset() {
      resets++;
    },
    dispose() {
      registered = false;
      paused = true;
      clearInterval(interval);
      window.removeEventListener('synthetic-engine-opportunity', advance);
      window.removeEventListener('synthetic-write-save', writeSave);
      keyTarget.removeEventListener('keydown', keyboard);
      keyTarget.removeEventListener('keyup', keyboard);
      oscillator.stop();
      oscillator.disconnect();
      node.disconnect();
      fixtureSend('engine-disposed', true);
    },
  };
}

function createFixtureFS() {
  const directories = new Set(['/']);
  const files = new Map();
  const FS = {
    lstat(path) {
      if (directories.has(path)) return { mode: 1, size: 0 };
      if (files.has(path)) return { mode: 2, size: files.get(path).length };
      throw Object.assign(new Error('missing'), { errno: 44 });
    },
    isFile: (mode) => mode === 2,
    isDir: (mode) => mode === 1,
    mkdir: (path) => directories.add(path),
    rmdir: (path) => directories.delete(path),
    open(path, flags = 'r') {
      if (flags === 'w') files.set(path, new Uint8Array());
      return { path, flags: flags === 'r' ? 0 : 1, isWrite: flags !== 'r', position: 0 };
    },
    readFile(path) {
      const stream = FS.open(path, 'r');
      try {
        return new Uint8Array(files.get(path));
      } finally {
        FS.close(stream);
      }
    },
    write(stream, bytes, offset, length, position = stream.position) {
      const before = files.get(stream.path) ?? new Uint8Array();
      const after = new Uint8Array(Math.max(before.length, position + length));
      after.set(before);
      after.set(bytes.subarray(offset, offset + length), position);
      files.set(stream.path, after);
      stream.position = position + length;
      return length;
    },
    close() {},
    writeFile(path, bytes) {
      const stream = FS.open(path, 'w');
      FS.write(stream, bytes, 0, bytes.length, 0);
      FS.close(stream);
    },
    unlink: (path) => files.delete(path),
    rename(from, to) {
      files.set(to, files.get(from));
      files.delete(from);
    },
  };
  return { FS, files };
}

function createRenderer(canvas) {
  const gl = canvas.getContext('webgl', { preserveDrawingBuffer: true });
  if (!gl) throw new Error('WebGL is unavailable');
  const compile = (type, source) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error('Fixture shader compilation failed');
    return shader;
  };
  const program = gl.createProgram();
  gl.attachShader(
    program,
    compile(
      gl.VERTEX_SHADER,
      'attribute vec2 p; varying vec2 v; void main(){v=(p+1.0)/2.0;gl_Position=vec4(p,0.0,1.0);}',
    ),
  );
  gl.attachShader(
    program,
    compile(
      gl.FRAGMENT_SHADER,
      'precision mediump float; varying vec2 v; void main(){gl_FragColor=vec4(v.x,v.y,0.4,1.0);}',
    ),
  );
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('Fixture shader link failed');
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, 'p');
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  gl.enableVertexAttribArray(position);
  return () => {
    gl.viewport(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < 8; i++) gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}
