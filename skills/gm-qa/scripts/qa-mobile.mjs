#!/usr/bin/env node
// Checks a game on a real Android phone. See ../references/android.md.
import { writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import * as phone from './phone.mjs';
import { walk } from './walk.mjs';

const USAGE = `usage: qa-mobile.mjs <command>
  run <game> [--role maker|admin] [--out <folder>]
                             the typing and control walk, upright and sideways; prints pass, fail or inconclusive
  setup                      download the phone (once, about 2.3 GB) from Google, checksums verified
  start | stop               boot it headless in ogm-heavy.slice, or shut it down
  open <url> [--auth <file>] open a page in Chrome, signed in with an ogm-qa-signin storage state
  eval <js> [--game]         run a script in the app's page, or inside the game's frame
  tap <x> <y> [ms]           touch the screen (pixels of the screenshot); ms holds the finger down
  swipe <x1> <y1> <x2> <y2> [ms]
  key <key>...               tap keys of the open keyboard by name: a b space delete shift enter
  type <text>                tap each letter of the text on the keyboard
  suggest [text]             list the suggestions above the keys, or tap one
  keyboard-visible           exit 0 and print its top edge when the keyboard is open, else exit 1
  rotate portrait|landscape
  back                       the phone's Back button
  ui-dump [file]             every on-screen element, the keyboard's keys included (XML)
  screenshot <file.png>`;

function misuse() {
  console.error(USAGE);
  process.exit(64);
}

const [command, ...rest] = process.argv.slice(2);
const option = (name) => {
  const at = rest.indexOf(name);
  return at < 0 ? undefined : rest.splice(at, 2)[1];
};
const numbers = () => {
  if (rest.length < 2 || rest.some((n) => !/^\d+$/u.test(n))) misuse();
  return rest;
};
const need = () => rest[0] ?? misuse();
const commands = {
  run: () => {
    const role = option('--role') ?? 'maker';
    const out = option('--out') ?? join(homedir(), '.cache/ogm-android/shots', need());
    return walk(need(), role, out);
  },
  setup: phone.setup,
  start: phone.start,
  stop: phone.stop,
  open: () => {
    const auth = option('--auth');
    return phone.open(need(), auth);
  },
  eval: async () => {
    const inGame = rest.includes('--game');
    console.log(await phone.evaluate(rest.find((arg) => arg !== '--game') ?? misuse(), inGame));
  },
  tap: () => {
    const [x, y, ms] = numbers();
    phone.tap(x, y, ms);
  },
  swipe: () => phone.shell(`input swipe ${numbers().join(' ')}`),
  key: () => phone.pressKeys(need() && rest),
  type: () => phone.pressKeys([...need()]),
  suggest: async () => console.log((await phone.suggest(rest[0])).join('\n')),
  'keyboard-visible': () => console.log(phone.keyboardTop() ?? phone.fail('the keyboard is closed')),
  rotate: () => phone.rotate(need()),
  back: phone.back,
  'ui-dump': async () => {
    const xml = await phone.uiDump();
    if (rest[0]) writeFileSync(rest[0], xml);
    else console.log(xml);
  },
  screenshot: () => phone.screenshot(need()),
};
if (!Object.hasOwn(commands, command ?? '')) misuse();
try {
  await commands[command]();
} catch (error) {
  console.error(`qa-mobile: ${error.message}`);
  process.exitCode = 1;
}
