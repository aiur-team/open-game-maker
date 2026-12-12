import { createLuantiAdapter, detectLuantiFeatures, loadLuantiRuntime, luantiManifestFields } from './sdk/index.js';

const gameRevisions = {
  mineclonia: '7410cf18a231b4dd094bd90dc534951ef17b4275',
  voxelibre: 'a5078bab2efbc8a670b8b10c290ade73aa87be6a',
};
const maxWorldBytes = 32 * 1024 * 1024;
const maxMetadataBytes = 1024;
const timeoutMs = 30_000;
const decoder = new TextDecoder();
const form = document.querySelector('form');
const canvas = document.querySelector('canvas');
const status = document.querySelector('output');
const saveButton = document.querySelector('#save');
let adapter;

async function loadBuildIdentity() {
  const response = await fetch('./runtime/build.txt', { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`Build identity failed with HTTP ${response.status}`);
  const [variant, digest, ...extra] = (await response.text()).trim().split(/\r?\n/u);
  if (variant !== 'baseline' && variant !== 'solo') throw new Error('Unrecognized Luanti build variant');
  if (extra.length || !/^[a-f0-9]{64}$/u.test(digest ?? '')) throw new Error('Invalid Luanti build digest');
  const engineRevision = `27e23e447ba6e0d0c67bd9e63aac19c703d1f3c0+${variant}+${digest}`;
  return { variant, engineRevision };
}

async function loadPack(name) {
  const response = await fetch(`./packs/${name}.pack`, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`Pack ${name} failed with HTTP ${response.status}`);
  return { name, bytes: new Uint8Array(await response.arrayBuffer()) };
}

async function readSave(file) {
  if (!file) return;
  if (file.size > maxWorldBytes + maxMetadataBytes) throw new Error('Test save is too big');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const split = bytes.subarray(0, maxMetadataBytes).indexOf(10);
  if (split < 1) throw new Error('Test save has no metadata');
  return { ...JSON.parse(decoder.decode(bytes.subarray(0, split))), bytes: bytes.subarray(split + 1) };
}

function loadEngine(variant) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timer = setTimeout(() => reject(new Error('Engine initialization timed out')), timeoutMs);
    globalThis.Module = { canvas };
    Object.assign(globalThis, adapter.callbacks, {
      emloop_terminal_output: (pointer, length) => {
        console.info(decoder.decode(globalThis.HEAPU8.slice(pointer, pointer + length)));
      },
      emloop_storage_error: reportFailure,
      emloop_exited: (exitStatus) => {
        adapter.callbacks.emloop_exited(exitStatus);
        // Launch and Save already report their own result while the button is disabled.
        if (saveButton.disabled) return;
        saveButton.disabled = true;
        status.value = `Luanti exited (${exitStatus}). Reload this page to start again.`;
      },
      emloop_ready: () => {
        clearTimeout(timer);
        try {
          const cwrap = globalThis.Module.cwrap.bind(globalThis.Module);
          if (variant === 'baseline') cwrap('emsocket_init', null, [])();
          resolve({
            cwrap,
            malloc: globalThis._malloc,
            free: globalThis._free,
            heapU8: () => globalThis.HEAPU8,
            heapU32: () => globalThis.HEAPU32,
          });
        } catch (error) {
          reject(error);
        }
      },
    });
    script.onerror = () => {
      clearTimeout(timer);
      reject(new Error('Engine script failed to load'));
    };
    script.src = './runtime/luanti.js';
    document.head.append(script);
  });
}

function reportFailure(error) {
  status.value = `${error instanceof Error ? error.message : error}. Close this tab before retrying.`;
  console.error(error);
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const started = performance.now();
  const gameId = form.elements.game.value;
  const file = form.elements.save.files[0];
  form.querySelector('fieldset').disabled = true;
  status.value = 'Launching…';
  try {
    const features = detectLuantiFeatures();
    const { variant, engineRevision } = await loadBuildIdentity();
    console.info('Luanti spike', { features, engineRevision, gameId, ...luantiManifestFields });
    const save = await readSave(file);
    adapter = createLuantiAdapter({
      gameId,
      gameRevision: gameRevisions[gameId],
      engineRevision,
      worldName: 'spike',
      maxWorldBytes,
      timeoutMs,
    });
    const [memory, basePack, gamePack] = await Promise.all([
      loadLuantiRuntime(features, () => loadEngine(variant)),
      loadPack('base'),
      loadPack(gameId),
    ]);
    await adapter.launch(memory, features, [basePack, gamePack], save);
    status.value = `First frame in ${Math.round(performance.now() - started)} ms`;
    console.info(status.value);
    saveButton.disabled = false;
    canvas.focus();
  } catch (error) {
    reportFailure(error);
  }
});

// The engine captures window input and can relock the canvas on the next mouse or key press.
const keepSaveInput = (event) => {
  if (event.target === saveButton) event.stopImmediatePropagation();
};
window.addEventListener('mousedown', keepSaveInput, true);
window.addEventListener('keydown', keepSaveInput, true);

saveButton.addEventListener('click', async () => {
  saveButton.disabled = true;
  status.value = 'Saving and exiting…';
  try {
    const { bytes, ...metadata } = await adapter.exitAndCapture();
    const url = URL.createObjectURL(new Blob([`${JSON.stringify(metadata)}\n`, bytes]));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${metadata.gameId}-spike.luanti-save`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status.value = `Saved ${bytes.byteLength} archive bytes. Reload this page and select the saved file to restore.`;
    console.info(status.value);
  } catch (error) {
    reportFailure(error);
  }
});

canvas.addEventListener('contextmenu', (event) => event.preventDefault());
