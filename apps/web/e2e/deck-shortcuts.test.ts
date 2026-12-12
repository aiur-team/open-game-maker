// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const writer = resolve(import.meta.dirname, '../public/deck/shortcuts.sh');
const art = ['portrait', 'wide', 'hero', 'logo', 'icon'];
// IEEE CRC32 of the exact stored Exe followed by appname, with Steam's high bit set.
const appId = 3_785_829_580;
const appIdBytes = Buffer.from('cc2ca7e1', 'hex');
const gridNames = ['p.png', '.png', '_hero.png', '_logo.png', '-icon.png'];
const url = 'https://ogm.example.test';
const header = Buffer.from('\0shortcuts\0');
const end = Buffer.from([8, 8]);
const originalEntry = Buffer.from(
  '\x000\0\x02appid\0\x09\0\0\x80\x01AppName\0Café racer\0\x01Exe\0"/usr/bin/racer"\0\x00tags\0\x010\0Favorites\0\x08\x08',
  'latin1',
);
const newEntry = Buffer.from('\x004\0\x02appid\0\x07\0\0\x80\x01appname\0Later game\0\x08', 'latin1');
const originalVdf = Buffer.concat([header, originalEntry, end]);

let home: string;
let config: string;
let backup: string;
let artDir: string;
let vdf: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ogm-deck-vdf-'));
  config = join(home, 'steam user', 'config');
  backup = join(home, 'backup');
  artDir = join(home, 'art');
  vdf = join(config, 'shortcuts.vdf');
  mkdirSync(config, { recursive: true });
  mkdirSync(artDir);
  for (const name of art) writeFileSync(join(artDir, `${name}.png`), name);
});

afterEach(() => rmSync(home, { recursive: true, force: true }));

function install(origin = url, env?: NodeJS.ProcessEnv) {
  return spawnSync('bash', [writer, 'install', config, origin, artDir, backup], {
    encoding: 'utf8',
    timeout: 20_000,
    env,
  });
}

function uninstall() {
  return spawnSync('bash', [writer, 'uninstall', config, backup], { encoding: 'utf8', timeout: 20_000 });
}

describe.skipIf(process.platform !== 'linux')('Deck shortcuts.vdf writer', () => {
  it('adds one stable Steam app ID and the five artwork slots without rewriting another shortcut', () => {
    writeFileSync(vdf, originalVdf);
    expect(install()).toMatchObject({ status: 0, stderr: '' });
    const installed = readFileSync(vdf);
    expect(installed.subarray(0, header.length + originalEntry.length)).toEqual(Buffer.concat([header, originalEntry]));
    expect(installed.includes(Buffer.concat([Buffer.from('\x02appid\0'), appIdBytes]))).toBe(true);
    expect(installed.includes(Buffer.from('run com.google.Chrome --kiosk --start-fullscreen'))).toBe(true);
    expect(installed.includes(Buffer.from(url))).toBe(true);
    for (const [index, suffix] of gridNames.entries()) {
      expect(readFileSync(join(config, 'grid', `${appId}${suffix}`), 'utf8')).toBe(art[index]);
    }
    expect(install()).toMatchObject({ status: 0, stderr: '' });
    expect(readFileSync(vdf)).toEqual(installed);
  });

  it('restores the pre-install state while retaining later shortcuts and artwork changes', () => {
    const grid = join(config, 'grid');
    const priorArt = join(grid, `${appId}.png`);
    const customArt = join(grid, `${appId}_hero.png`);
    const removedArt = join(grid, `${appId}_logo.png`);
    mkdirSync(grid);
    writeFileSync(priorArt, 'prior artwork');
    writeFileSync(removedArt, 'prior logo');
    writeFileSync(vdf, originalVdf);
    expect(install()).toMatchObject({ status: 0, stderr: '' });
    writeFileSync(vdf, Buffer.concat([readFileSync(vdf).subarray(0, -end.length), newEntry, end]));
    writeFileSync(customArt, 'custom artwork');
    rmSync(removedArt);

    expect(install()).toMatchObject({ status: 0, stderr: '' });
    expect(readFileSync(customArt, 'utf8')).toBe('custom artwork');
    expect(existsSync(removedArt)).toBe(false);

    expect(uninstall()).toMatchObject({ status: 0, stderr: '' });
    expect(readFileSync(vdf)).toEqual(Buffer.concat([header, originalEntry, newEntry, end]));
    expect(readFileSync(priorArt, 'utf8')).toBe('prior artwork');
    expect(readFileSync(customArt, 'utf8')).toBe('custom artwork');
    expect(existsSync(removedArt)).toBe(false);
    expect(existsSync(join(grid, `${appId}p.png`))).toBe(false);
    expect(uninstall()).toMatchObject({ status: 0, stderr: '' });
    expect(readFileSync(vdf)).toEqual(Buffer.concat([header, originalEntry, newEntry, end]));
  });

  it('changes the host while keeping the same shortcut and Steam-managed fields', () => {
    expect(install()).toMatchObject({ status: 0, stderr: '' });
    const steamEdited = readFileSync(vdf);
    const playTime = steamEdited.indexOf(Buffer.from('LastPlayTime\0')) + 'LastPlayTime\0'.length;
    steamEdited.writeUInt32LE(42, playTime);
    writeFileSync(vdf, steamEdited);

    expect(install('https://other.example.test')).toMatchObject({ status: 0, stderr: '' });
    const expected = Buffer.from(steamEdited.toString('latin1').replace(url, 'https://other.example.test'), 'latin1');
    expect(readFileSync(vdf)).toEqual(expected);
  });

  it('removes a shortcut renamed in Steam while keeping the rest of the library', () => {
    writeFileSync(vdf, originalVdf);
    expect(install()).toMatchObject({ status: 0, stderr: '' });
    const renamed = readFileSync(vdf)
      .toString('latin1')
      .replace('appname\0Open Game Maker\0', 'appname\0OGM on Deck\0');
    writeFileSync(vdf, Buffer.from(renamed, 'latin1'));

    expect(uninstall()).toMatchObject({ status: 0, stderr: '' });
    expect(readFileSync(vdf)).toEqual(originalVdf);
  });

  it('updates and removes the shortcut when Steam stores its executable without quotes', () => {
    writeFileSync(vdf, originalVdf);
    expect(install()).toMatchObject({ status: 0, stderr: '' });
    const unquoted = readFileSync(vdf)
      .toString('latin1')
      .replace('exe\0"/usr/bin/flatpak"\0', 'exe\0/usr/bin/flatpak\0');
    writeFileSync(vdf, Buffer.from(unquoted, 'latin1'));

    expect(install('https://other.example.test')).toMatchObject({ status: 0, stderr: '' });
    expect(readFileSync(vdf)).toEqual(Buffer.from(unquoted.replace(url, 'https://other.example.test'), 'latin1'));
    expect(uninstall()).toMatchObject({ status: 0, stderr: '' });
    expect(readFileSync(vdf)).toEqual(originalVdf);
  });

  it('keeps the original backup when Steam loses the live shortcut file', () => {
    writeFileSync(vdf, originalVdf);
    expect(install()).toMatchObject({ status: 0, stderr: '' });
    rmSync(vdf);

    expect(install()).toMatchObject({ status: 1 });
    expect(existsSync(vdf)).toBe(false);
    const result = uninstall();
    expect(result).toMatchObject({ status: 1 });
    expect(result.stderr).toContain(join(backup, 'original', 'shortcuts.vdf'));
    expect(readFileSync(join(backup, 'original', 'shortcuts.vdf'))).toEqual(originalVdf);
  });

  it('preserves both live and backed-up artwork when an older backup cannot identify the installed art', () => {
    const grid = join(config, 'grid');
    const filename = `${appId}.png`;
    const wide = join(grid, filename);
    mkdirSync(grid);
    writeFileSync(wide, 'prior artwork');
    writeFileSync(vdf, originalVdf);
    expect(install()).toMatchObject({ status: 0, stderr: '' });
    const original = join(backup, 'original');
    rmSync(join(original, `${filename}.sha256`), { force: true });
    writeFileSync(wide, 'custom artwork');

    const result = uninstall();
    expect(result).toMatchObject({ status: 1 });
    expect(result.stderr).toContain(original);
    expect(readFileSync(vdf)).toEqual(originalVdf);
    expect(readFileSync(wide, 'utf8')).toBe('custom artwork');
    expect(readFileSync(join(original, filename), 'utf8')).toBe('prior artwork');
  });

  it('keeps the library and earlier artwork unchanged when a later artwork copy fails', () => {
    const grid = join(config, 'grid');
    const portrait = join(grid, `${appId}p.png`);
    mkdirSync(grid);
    writeFileSync(portrait, 'prior portrait');
    writeFileSync(vdf, originalVdf);
    const tools = join(home, 'bin');
    mkdirSync(tools);
    writeFileSync(
      join(tools, 'cp'),
      '#!/usr/bin/env bash\ncase "$2" in */wide.png) exit 1;; esac\nexec /usr/bin/cp "$@"\n',
      { mode: 0o700 },
    );

    expect(install(url, { PATH: `${tools}:/usr/bin:/bin` })).toMatchObject({ status: 1 });
    expect(readFileSync(vdf)).toEqual(originalVdf);
    expect(readFileSync(portrait, 'utf8')).toBe('prior portrait');
    expect(existsSync(backup)).toBe(false);
  });

  it('rolls back published artwork if replacing the VDF fails, then can retry', () => {
    const grid = join(config, 'grid');
    const portrait = join(grid, `${appId}p.png`);
    mkdirSync(grid);
    writeFileSync(portrait, 'prior portrait');
    writeFileSync(vdf, originalVdf);
    const tools = join(home, 'bin');
    mkdirSync(tools);
    writeFileSync(
      join(tools, 'mv'),
      '#!/usr/bin/env bash\ncase "${!#}" in */shortcuts.vdf) exit 1;; esac\nexec /usr/bin/mv "$@"\n',
      { mode: 0o700 },
    );

    expect(install(url, { PATH: `${tools}:/usr/bin:/bin` })).toMatchObject({ status: 1 });
    expect(readFileSync(vdf)).toEqual(originalVdf);
    expect(readFileSync(portrait, 'utf8')).toBe('prior portrait');
    expect(existsSync(join(grid, `${appId}.png`))).toBe(false);

    expect(install()).toMatchObject({ status: 0, stderr: '' });
    expect(readFileSync(portrait, 'utf8')).toBe('portrait');
    expect(uninstall()).toMatchObject({ status: 0, stderr: '' });
    expect(readFileSync(portrait, 'utf8')).toBe('prior portrait');
  });

  it('restores published artwork even when removing the staged VDF fails', () => {
    const grid = join(config, 'grid');
    const portrait = join(grid, `${appId}p.png`);
    mkdirSync(grid);
    writeFileSync(portrait, 'prior portrait');
    writeFileSync(vdf, originalVdf);
    const tools = join(home, 'bin');
    mkdirSync(tools);
    for (const [command, pattern] of [
      ['mv', '*/shortcuts.vdf'],
      ['rm', '*/.ogm-shortcuts.*'],
    ]) {
      writeFileSync(
        join(tools, command),
        `#!/usr/bin/env bash\ncase "\${!#}" in ${pattern}) exit 1;; esac\nexec /usr/bin/${command} "$@"\n`,
        { mode: 0o700 },
      );
    }

    expect(install(url, { PATH: `${tools}:/usr/bin:/bin` })).toMatchObject({ status: 1 });
    expect(readFileSync(vdf)).toEqual(originalVdf);
    expect(readFileSync(portrait, 'utf8')).toBe('prior portrait');
    expect(existsSync(join(grid, `${appId}.png`))).toBe(false);
  });

  it('preserves a large library with long emulation shortcut options byte for byte', () => {
    const entries = Array.from({ length: 500 }, (_, index) =>
      Buffer.from(
        `\0${index}\0\x01appname\0Imported game ${index}\0\x01exe\0"/usr/bin/flatpak"\0` +
          `\x01LaunchOptions\0run emulator "/roms/${'Very Long Folder/'.repeat(12)}game-${index}.zip"\0\x08`,
      ),
    );
    const library = Buffer.concat([header, ...entries, end]);
    writeFileSync(vdf, library);

    expect(install()).toMatchObject({ status: 0, stderr: '' });
    expect(uninstall()).toMatchObject({ status: 0, stderr: '' });
    expect(readFileSync(vdf)).toEqual(library);
  }, 45_000);

  it('refuses an existing shortcut with the same app ID before touching the library', () => {
    const collision = Buffer.from(originalVdf);
    appIdBytes.copy(collision, header.length + originalEntry.indexOf(Buffer.from('appid\0')) + 'appid\0'.length);
    writeFileSync(vdf, collision);
    expect(install()).toMatchObject({ status: 1, stderr: 'Steam already uses the Open Game Maker shortcut ID.\n' });
    expect(readFileSync(vdf)).toEqual(collision);
    expect(existsSync(backup)).toBe(false);
  });

  it('removes a shortcuts file that it created in an empty Steam library', () => {
    expect(install()).toMatchObject({ status: 0, stderr: '' });
    expect(uninstall()).toMatchObject({ status: 0, stderr: '' });
    expect(existsSync(vdf)).toBe(false);
  });

  it('rejects malformed files and launch options before backing up or changing Steam', () => {
    writeFileSync(vdf, originalVdf.subarray(0, -1));
    expect(install().stderr).toContain('shortcuts.vdf');
    expect(readFileSync(vdf)).toEqual(originalVdf.subarray(0, -1));
    writeFileSync(vdf, originalVdf);
    expect(install('https://ogm.example.test --flag').status).not.toBe(0);
    expect(readFileSync(vdf)).toEqual(originalVdf);
    expect(existsSync(backup)).toBe(false);
  });
});
