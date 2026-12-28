/* Called by ./gh for a call that writes: `check.mjs <real gh> <command> <arguments>`. Runs the real gh, or refuses. */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { constants, homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const LIST = process.env.OGM_PRIVATE_WORDS_FILE || join(homedir(), '.config/ogm/private-words.txt');
const [, , gh, command, ...args] = process.argv;
const api = command === 'api';

/** The rule of .githooks/pre-push: what stands between the words of an entry does not matter. */
function patterns() {
  let text = '';
  try {
    text = readFileSync(LIST, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return text
    .split('\n')
    .filter((line) => !line.trim().startsWith('#'))
    .map((line) => line.split(/[-_\s]+/u).filter(Boolean))
    .filter((parts) => parts.length > 0)
    .sort((a, b) => b.join('').length - a.join('').length)
    .map((parts) =>
      parts.map((part) => part.replace(/[\\^$.*+?()[\]{}|/]/gu, '\\$&')).join('(?:[-_./\\s]|\\\\[ntr])*'),
    );
}

/** The part of an argument before a file's path, when gh reads that file. */
function beforePath(arg, flag) {
  if (api) {
    if (flag === '--input') return '';
    const field = /^(?:--input=|(?:-i?F=?|--field=)[^=]+=@)/u.exec(arg);
    return field?.[0] ?? (/^(?:-i?F|--field)$/u.test(flag) ? /^[^=]+=@/u.exec(arg)?.[0] : undefined);
  }
  if (/^(?:--body-file|-[dfwec]*F)$/u.test(flag)) return '';
  return /^(?:--body-file=|-[dfwec]*F=?)(?=.)/u.exec(arg)?.[0];
}

let input;
let scratch;
const texts = [];
/** Notes each text that is sent. A pipe can be read once, so gh gets a copy of what was in it. */
function read(arg, index) {
  const flag = args[index - 1] ?? '';
  const before = beforePath(arg, flag);
  const path = before === undefined ? undefined : arg.slice(before.length);
  const name = `argument ${index + 1}${/^(?:--[a-z-]+|-[a-z]{1,2})$/iu.test(flag) ? ` (${flag})` : ''}`;
  if (path === '-' || path === '/dev/stdin') {
    input ??= readFileSync(0);
    texts.push([name, input.toString()]);
    return `${before}-`;
  }
  const file = path && statSync(path, { throwIfNoEntry: false });
  /* No such file: gh says so itself. */
  if (!file) {
    texts.push([name, arg]);
    return arg;
  }
  const content = readFileSync(path);
  texts.push([name, content.toString()]);
  if (file.isFile()) return arg;
  scratch ??= mkdtempSync(join(tmpdir(), 'gh-'));
  const copy = join(scratch, String(index));
  writeFileSync(copy, content);
  return before + copy;
}

/** Where the call goes: a repository, '' for the one of this folder, or undefined when it cannot be told. */
function repository() {
  if (api) {
    const path = args
      .map((arg) => /^(?:https?:\/\/api\.github\.com)?\/?repos\/([^/]+\/[^/?]+)/u.exec(arg)?.[1])
      .find(Boolean);
    if (/^(?:\{owner\}|:owner)\/(?:\{repo\}|:repo)$/u.test(path)) return process.env.GH_REPO ?? '';
    return /[{:]/u.test(path ?? '{') ? undefined : path;
  }
  const said = /^(?:--body|-b|--title|-t|--comment|-c|--subject)$/u;
  const url = args.find(
    (arg, at) =>
      /^https?:\/\/github\.com\/[^/\s]+\/[^/\s]+\/(?:pull|issues)\/\d+\S*$/u.test(arg) && !said.test(args[at - 1]),
  );
  if (url) return url.split('/').slice(3, 5).join('/');
  const flag = args.findIndex((arg) => arg === '-R' || arg === '--repo');
  const inline = args.map((arg) => /^(?:--repo=|-R=?)(.+)$/u.exec(arg)?.[1]).find(Boolean);
  return (flag >= 0 ? args[flag + 1] : inline) ?? process.env.GH_REPO ?? '';
}

/** Asked only when a word was found, so that an ordinary call costs no request. */
function visibility() {
  const target = repository();
  if (target === undefined) return '';
  const view = ['repo', 'view', ...(target ? [target] : []), '--json', 'visibility', '--jq', '.visibility'];
  return spawnSync(gh, view, { encoding: 'utf8' }).stdout?.trim();
}

function refused() {
  const words = patterns();
  if (words.length === 0) return false;
  const any = new RegExp(words.join('|'), 'giu');
  const plain = texts.map(([name, text]) => [
    name,
    api ? text.replace(/\\u([0-9a-f]{4})/giu, (_, code) => String.fromCharCode(parseInt(code, 16))) : text,
  ]);
  const found = plain.filter(([, text]) => text.search(any) >= 0);
  if (found.length === 0) return false;
  const graphql = args.some((arg) => /^\/?graphql$/u.test(arg));
  if (graphql && !plain.some(([, text]) => /\bmutation\b/u.test(text))) return false;
  const seen = visibility();
  if (seen === 'PRIVATE' || seen === 'INTERNAL') return false;
  const where = seen === 'PUBLIC' ? 'the repository is public' : 'the repository may be public';
  console.error(`gh: refused, ${where}, and the text has words from the private list of this machine.`);
  for (const [name, text] of found)
    text
      .replace(any, '***')
      .split('\n')
      .forEach((line, at) => {
        if (line.includes('***'))
          console.error(`  ${name.replace(any, '***')}, line ${at + 1}: ${line.trim().slice(0, 120)}`);
      });
  console.error('Say "an imported game" in place of the name, or write it in the game\'s own repository.');
  return true;
}

try {
  const checked = args.map(read);
  if (refused()) process.exitCode = 1;
  else {
    const stdio = [input ? 'pipe' : 'inherit', 'inherit', 'inherit'];
    const { status, signal, error } = spawnSync(gh, checked, { stdio, ...(input && { input }) });
    if (error && error.code !== 'EPIPE') throw error;
    process.exitCode = status ?? 128 + constants.signals[signal];
  }
} catch (error) {
  console.error(`gh: not sent, the check for private words failed (${error.code ?? 'fault'}). Reading still works.`);
  process.exitCode = 1;
} finally {
  if (scratch) rmSync(scratch, { recursive: true, force: true });
}
