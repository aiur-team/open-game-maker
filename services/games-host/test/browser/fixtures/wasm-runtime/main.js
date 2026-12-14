/* global AudioContext, Blob, URL, Worker, WebAssembly, URLSearchParams, document, window, crossOriginIsolated, Event */

const params = new URLSearchParams(window.location.search);
const shared = params.get('wasmThreads') === '1';
const workerUrl = new URL('./worker.js', import.meta.url);
const wasmUrl = new URL(shared ? './shared.wasm' : './answer.wasm', import.meta.url);

function start() {
  if (shared && (!crossOriginIsolated || typeof SharedArrayBuffer !== 'function')) {
    document.body.dataset.result = 'runtime-unsupported';
    return;
  }
  const directProbe = params.get('worker') === 'direct';
  const moduleWorker = shared && window.origin !== 'null';
  if (moduleWorker) workerUrl.searchParams.set('wasmThreads', '1');
  const direct = directProbe || moduleWorker;
  const source = `importScripts(${JSON.stringify(workerUrl.href)});`;
  const url = direct ? workerUrl : URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  try {
    const worker = new Worker(url, { type: moduleWorker ? 'module' : 'classic' });
    const memory = shared ? new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true }) : undefined;
    worker.onmessage = ({ data }) => {
      if (typeof data.tick === 'number') {
        document.body.dataset.tick = data.tick;
        return;
      }
      if (!direct) URL.revokeObjectURL(url);
      if (data.error) {
        document.body.dataset.result = data.error;
        return;
      }
      const answer = memory ? Atomics.load(new Int32Array(memory.buffer), 0) : data.answer;
      document.querySelector('canvas').getContext('2d').fillRect(0, 0, 16, 16);
      document.body.dataset.result = `ready:${answer}`;
      window.dispatchEvent(new Event('gm-frame-ready'));
    };
    worker.onerror = () => {
      if (!direct) URL.revokeObjectURL(url);
      document.body.dataset.result = directProbe ? 'direct-blocked' : 'worker-failed';
    };
    worker.postMessage({ wasmUrl: wasmUrl.href, memory });
  } catch (error) {
    if (!direct) URL.revokeObjectURL(url);
    document.body.dataset.result = directProbe && error.name === 'SecurityError' ? 'direct-blocked' : error.message;
  }
}

document.querySelector('button').onclick = async () => {
  const context = new AudioContext();
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  gain.gain.value = 0.001;
  oscillator.connect(gain).connect(context.destination);
  oscillator.start();
  await context.resume();
  document.body.dataset.audio = context.state;
};

start();
