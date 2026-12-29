// A real Android phone (emulator, Chrome, Google's keyboard), driven through adb and DevTools. See ../references/android.md.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const sdk = process.env.OGM_ANDROID_SDK || join(homedir(), '.cache/android-sdk');
const home = process.env.OGM_ANDROID_HOME || join(homedir(), '.cache/ogm-android');
const unit = 'ogm-android';
const serial = 'emulator-5584';
const devtools = 9333;
const image = 'system-images/android-36/google_apis/x86_64/';
const google = 'https://dl.google.com/android/repository/';
// The checksums are the ones Google's repository index publishes (repository2-3.xml, sys-img2-3.xml).
const IDLE =
  'as as.oss googlequicksearchbox gm calendar apps.maps apps.photos apps.youtube.music youtube apps.messaging apps.docs apps.wellbeing apps.safetyhub projection.gearhead settings.intelligence odad ondevicepersonalization.services federatedcompute healthconnect.controller partnersetup'.split(
    ' ',
  );
const downloads = [
  ['platform-tools_r37.0.3-linux.zip', 'e1579b288a7ae4e9bc28dedec6a154d78b3c04ed', '.'],
  ['emulator-linux_x64-16970787.zip', '5f7314368fc6c05c937f6991bb4106214dc389e7', '.'],
  ['sys-img/google_apis/x86_64-36_r07.zip', 'c6bf44bdcd885bb902b4ba752d111a073ad7a817', dirname(image)],
];

export class PhoneError extends Error {}

export function fail(message) {
  throw new PhoneError(message);
}
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { maxBuffer: 64 * 1024 * 1024, timeout: 60_000, ...options });
  if (result.status !== 0 && !options.allowFail) {
    fail(`${command} ${args[0]} failed: ${String(result.stderr || result.error || '').trim().slice(0, 300)}`);
  }
  return result.stdout ?? Buffer.alloc(0);
}
const adb = (args, options) => run(join(sdk, 'platform-tools/adb'), ['-s', serial, ...args], options);
export const shell = (command, options) => adb(['shell', command], options).toString();

export async function setup() {
  for (const [name, sha1, folder] of downloads) {
    const target = join(sdk, folder);
    const zip = join(sdk, name.split('/').at(-1));
    mkdirSync(target, { recursive: true });
    run('curl', ['-fsSL', '--retry', '3', '-o', zip, google + name], { timeout: 3_600_000 });
    const hash = createHash('sha1');
    for await (const part of createReadStream(zip)) hash.update(part);
    if (hash.digest('hex') !== sha1) fail(`${name} does not match Google's checksum`);
    run('unzip', ['-qo', zip, '-d', target], { timeout: 1_200_000 });
    rmSync(zip);
  }
  console.log(`phone installed in ${sdk}`);
}

function writePhone() {
  const phone = join(home, 'avd/ogm.avd');
  if (existsSync(join(phone, 'config.ini'))) return;
  mkdirSync(phone, { recursive: true });
  writeFileSync(join(home, 'avd/ogm.ini'), `avd.ini.encoding=UTF-8\npath=${phone}\ntarget=android-36\n`);
  const config = {
    'AvdId': 'ogm',
    'PlayStore.enabled': 'false',
    'abi.type': 'x86_64',
    'disk.dataPartition.size': '6G',
    'hw.cpu.arch': 'x86_64',
    'hw.cpu.ncore': '4',
    'hw.gpu.enabled': 'yes',
    'hw.gpu.mode': 'swiftshader_indirect',
    'hw.initialOrientation': 'portrait',
    // With a computer keyboard attached Android hides its own, which is the thing under test.
    'hw.keyboard': 'no',
    'hw.lcd.density': '320',
    'hw.lcd.height': '1600',
    'hw.lcd.width': '720',
    'hw.mainKeys': 'no',
    'hw.ramSize': '3072',
    'image.sysdir.1': image,
    'tag.id': 'google_apis',
  };
  const lines = Object.entries(config).map(([name, value]) => `${name}=${value}`);
  writeFileSync(join(phone, 'config.ini'), `${lines.join('\n')}\n`);
}

const running = () => spawnSync('systemctl', ['--user', 'is-active', '--quiet', unit]).status === 0;

export async function start() {
  if (!existsSync(join(sdk, 'emulator/emulator'))) fail('run setup first');
  const available = Number(/MemAvailable:\s+(\d+)/u.exec(readFileSync('/proc/meminfo', 'utf8'))[1]) / 1024 ** 2;
  // The phone takes up to 5 GB, and 8 GB stays free for the host's other services.
  if (!running() && available < 13) fail(`only ${available.toFixed(1)} GB of memory is available; 13 needed`);
  writePhone();
  if (!running()) {
    run('systemd-run', [
      '--user', `--unit=${unit}`, '--collect', '--slice=ogm-heavy.slice', '-p', 'OOMScoreAdjust=800',
      '-p', 'MemoryMax=6G', `--setenv=ANDROID_AVD_HOME=${join(home, 'avd')}`, `--setenv=ANDROID_SDK_ROOT=${sdk}`,
      `--setenv=ANDROID_USER_HOME=${home}`, join(sdk, 'emulator/emulator'), '-avd', 'ogm', '-port', serial.split('-')[1],
      '-no-window', '-no-audio', '-no-boot-anim', '-no-snapshot', '-no-metrics', '-gpu', 'swiftshader_indirect',
      '-memory', '3072', '-cores', '4',
    ]); // prettier-ignore
  }
  const began = Date.now();
  while (shell('getprop sys.boot_completed', { allowFail: true }).trim() !== '1') {
    if (!running()) fail(`the emulator stopped; see journalctl --user -u ${unit}`);
    if (Date.now() - began > 600_000) fail('not booted after 10 minutes');
    await sleep(3000);
  }
  shell('settings put system accelerometer_rotation 0; svc power stayon true; settings put global hide_error_dialogs 1; input keyevent 82');
  // The phone's other Google apps would take the memory the games need.
  shell(IDLE.map((name) => `pm disable-user --user 0 com.google.android.${name} >/dev/null 2>&1`).join('; '));
  // Chrome's first-run pages would cover the first address opened.
  shell('echo "chrome --disable-fre --no-default-browser-check --no-first-run" > /data/local/tmp/chrome-command-line');
  shell('am set-debug-app --persistent com.android.chrome');
  console.log(`phone ready after ${Math.round((Date.now() - began) / 1000)} s`);
}

export function stop() {
  if (!running()) return console.log('phone already stopped');
  adb(['emu', 'kill'], { allowFail: true });
  run('systemctl', ['--user', 'stop', unit], { allowFail: true });
  console.log('phone stopped');
}

/** A DevTools connection to Chrome on the phone. */
async function connect() {
  adb(['forward', `tcp:${devtools}`, 'localabstract:chrome_devtools_remote']);
  let info;
  for (let tries = 0; !info && tries < 120; tries += 1) {
    info = await fetch(`http://127.0.0.1:${devtools}/json/version`).then((r) => r.json()).catch(() => undefined);
    if (!info) await sleep(1000);
  }
  if (!info) fail('Chrome does not answer; open a page first');
  const socket = new WebSocket(info.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => Object.assign(socket, { onopen: resolve, onerror: reject }));
  const waiting = new Map();
  const contexts = [];
  let next = 0;
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === 'Runtime.executionContextCreated') contexts.push(message.params.context);
    waiting.get(message.id)?.(message);
    waiting.delete(message.id);
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = ++next;
      const timer = setTimeout(() => reject(new Error(`${method}: no answer`)), 60_000);
      waiting.set(id, ({ result, error }) => {
        clearTimeout(timer);
        if (error) reject(new Error(`${method}: ${error.message}`));
        else resolve(result);
      });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  return { send, contexts, close: () => socket.close() };
}

export async function open(url, auth) {
  shell('am start -n com.android.chrome/com.google.android.apps.chrome.Main');
  const { send, close } = await connect();
  if (auth) {
    const { cookies } = JSON.parse(readFileSync(auth, 'utf8'));
    await send('Storage.setCookies', { cookies });
  }
  // One tab: a game left open in another keeps the phone busy.
  const { targetInfos } = await send('Target.getTargets', { filter: [{ type: 'page' }] });
  const { targetId } = await send('Target.createTarget', { url });
  for (const old of targetInfos) await send('Target.closeTarget', { targetId: old.targetId });
  await send('Target.activateTarget', { targetId });
  close();
}

export async function evaluate(expression, inGame) {
  const { send, contexts, close } = await connect();
  const { targetInfos } = await send('Target.getTargets', { filter: [{ type: 'page' }] });
  if (!targetInfos.length) fail('no page is open');
  const { sessionId } = await send('Target.attachToTarget', { targetId: targetInfos[0].targetId, flatten: true });
  await send('Runtime.enable', {}, sessionId);
  // The game runs in the page's sandboxed frame.
  const { frameTree } = await send('Page.getFrameTree', {}, sessionId);
  const frame = inGame ? frameTree.childFrames?.[0]?.frame : frameTree.frame;
  const context = contexts.findLast(({ auxData }) => auxData.isDefault && auxData.frameId === frame?.id);
  if (!context) fail('the game is not on the page yet');
  const { result, exceptionDetails } = await send(
    'Runtime.evaluate',
    { expression, contextId: context.id, returnByValue: true, awaitPromise: true },
    sessionId,
  );
  close();
  if (exceptionDetails) fail(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
}

export async function uiDump() {
  // The dump waits for a still screen, which a moving game can take a few tries to give.
  for (let tries = 0; tries < 5; tries += 1) {
    const xml = shell('rm -f /sdcard/ui.xml; uiautomator dump --windows /sdcard/ui.xml >/dev/null; cat /sdcard/ui.xml', {
      allowFail: true,
    });
    if (xml.includes('<node')) return xml;
    await sleep(1000);
  }
  return fail('the screen never held still for a dump');
}

/** The keyboard's elements in a dump, each with its real place on the screen. */
export function keyboardIn(xml) {
  // The suggestions are the elements inside their holder, which ends at the next named key.
  let suggesting = false;
  const found = [];
  for (const [node] of xml.matchAll(/<node [^>]*>/gu)) {
    const read = (name) => new RegExp(` ${name}="([^"]*)"`, 'u').exec(node)?.[1] ?? '';
    if (read('package') !== 'com.google.android.inputmethod.latin') continue;
    const id = read('resource-id').split('/').at(-1);
    if (id === 'softkey_holder_fixed_candidates') suggesting = true;
    else if (id.startsWith('key_pos_')) suggesting = false;
    const name = read('content-desc');
    if (!name) continue;
    const [left, top, right, bottom] = read('bounds').match(/\d+/gu).map(Number);
    found.push({ id, name, suggestion: suggesting, x: (left + right) >> 1, y: (top + bottom) >> 1 });
  }
  return found;
}

/** The places to tap for these key names. */
export function placesOf(keys, names) {
  return names.map((name) => {
    const label = name.toLowerCase();
    const id = NAMED[label === ' ' ? 'space' : label];
    const key = keys.find((k) => (id ? k.id === id : k.id.startsWith('key_pos_') && k.name.toLowerCase() === label));
    return key ?? fail(`no key "${name}" on the keyboard now; it has: ${keys.map((k) => k.name).join(' ')}`);
  });
}

async function keyboard() {
  const found = keyboardIn(await uiDump());
  if (!found.some(({ id }) => id === 'key_pos_del')) fail('the keyboard is not open');
  return found;
}

const NAMED = { space: 'key_pos_space', delete: 'key_pos_del', shift: 'key_pos_shift', enter: 'key_pos_ime_action' };

export async function pressKeys(names) {
  for (const { x, y } of placesOf(await keyboard(), names)) {
    shell(`input tap ${x} ${y}`);
    await sleep(200);
  }
}

export async function suggest(text) {
  const words = (await keyboard()).filter(({ suggestion }) => suggestion);
  if (!text) return words.map(({ name }) => name);
  const word = words.find(({ name }) => name === text) ?? fail(`not suggested: ${words.map((w) => w.name).join(' ')}`);
  shell(`input tap ${word.x} ${word.y}`);
  return [];
}

/** The top edge of the keyboard in screenshot pixels, or undefined when it is closed. */
export function keyboardTop() {
  if (!/mInputShown=true/u.test(shell('dumpsys input_method'))) return undefined;
  const region = /touchable region=SkRegion\(\(\d+,(\d+)/u.exec(shell('dumpsys window InputMethod'));
  return region ? Number(region[1]) : undefined;
}

export const tap = (x, y, ms = 150) => shell(`input swipe ${x} ${y} ${x} ${y} ${ms}`);
export const back = () => shell('input keyevent KEYCODE_BACK');
export const screenshot = (file) => writeFileSync(file, adb(['exec-out', 'screencap', '-p']));

export function rotate(way) {
  const turn = { portrait: 0, landscape: 1 }[way] ?? fail('rotate takes portrait or landscape');
  shell(`settings put system accelerometer_rotation 0; settings put system user_rotation ${turn}`);
}

/** Crashes Android recorded since the last clear. */
export const crashes = () => shell('logcat -b crash -d');
export const clearCrashes = () => shell('logcat -b crash -c');
