import { Buffer } from 'node:buffer';
import { createHash, createPrivateKey, createPublicKey } from 'node:crypto';
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { PNG } from 'pngjs';

const now = '2026-12-12T12:00:00.000Z';
const apiBase = 'https://ogm.invalid/api/v1';
const id = (prefix, index) => `${prefix}_${String(index).padStart(26, '0')}`;
const hash = (value) => createHash('sha256').update(value).digest('hex');

function write(path, contents, mode) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents, { mode });
}

const json = (path, value) => write(path, JSON.stringify(value));

function logo(size, colors) {
  const icon = new PNG({ width: size, height: size });
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const centerX = (x + 0.5) / size - 0.5;
      const centerY = (y + 0.5) / size - 0.5;
      const dot = Math.hypot(centerX * 0.85, centerY) < 0.28;
      const shine = dot && Math.hypot(centerX + 0.11, centerY + 0.13) < 0.08;
      const rgba = shine ? [255, 250, 228, 255] : dot ? colors[1] : colors[0];
      icon.data.set(rgba, (y * size + x) * 4);
    }
  }
  return PNG.sync.write(icon);
}

export function stagePlayerFixture(directory, scenario, confirmButton = 'auto') {
  const root = join(directory, 'OGM');
  const run = join(directory, 'run');
  const sys = join(directory, 'sys-fixture');
  const data = (file) => join(root, 'data', file);
  const cache = (file) => join(root, 'cache', file);
  const paired = scenario !== 'unpaired';
  const updating = scenario === 'library-ready' || scenario === 'library-downloading';
  const deviceId = id('dev', 1);
  // Derive the identity from a fixture seed. No shipped credential is used.
  const seed = Buffer.alloc(32, 3);
  const key = createPrivateKey({
    key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]),
    format: 'der',
    type: 'pkcs8',
  });
  const publicKey = createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url');
  json(data('device.json'), { v: 1, deviceId, publicKey, createdAt: now, runtime: 'ogm-miyoo/0.4.0' });
  write(data('device.key'), seed.toString('base64url'), 0o600);
  if (paired) {
    json(data('credential.json'), {
      deviceToken: `ogd1.${deviceId}.${'A'.repeat(43)}`,
      userId: id('usr', 1),
      displayName: 'Kevin',
      apiBase,
    });
  }
  json(
    data('profiles.json'),
    ['Kevin', 'Mia'].map((name, index) => ({
      profileId: id('prf', index + 1),
      name,
      color: index === 0 ? '#4ea1ff' : '#ecad79',
      createdAt: now,
    })),
  );
  json(data('player-settings.json'), { confirmButton, autoDownload: true, installOnStart: false, volume: 0.8 });
  write(join(root, 'runtime/current'), '0.4.0\n');
  write(join(run, 'net/heartbeat'), '1\n');
  write(join(sys, 'sys/class/net/wlan0/operstate'), updating ? 'up\n' : 'down\n');
  write(join(sys, 'customer/app/axp_test'), '#!/bin/sh\nprintf \'%s\\n\' \'{"battery":76,"charging":false}\'\n', 0o755);
  write(join(sys, 'dev/urandom'), Buffer.alloc(128, 61));

  const games = [
    {
      slug: scenario.startsWith('save-export') ? 'blobs' : 'blobs-flip',
      title: 'Blobs Flip',
      version: '1.2.0',
      colors: [
        [25, 37, 70, 255],
        [102, 194, 250, 255],
      ],
    },
    {
      slug: 'pocket-dash',
      title: 'Pocket Dash',
      version: '0.9.0',
      colors: [
        [72, 38, 48, 255],
        [244, 165, 84, 255],
      ],
    },
  ];
  for (const [index, game] of games.entries()) {
    const buildId = id('bld', index + 1);
    const gameId = id('g', index + 1);
    const gamePath = join(root, 'games', game.slug);
    const build = join(gamePath, buildId);
    const icon = index === 0 ? 'media/icon-32.png' : 'media/icon.png';
    const asset = logo(index === 0 ? 32 : 256, game.colors);
    const entry = 'game.js';
    const files = {
      [entry]: { sha256: hash(''), size: 0 },
      [icon]: { sha256: hash(asset), size: asset.length },
    };
    write(join(gamePath, 'current'), `${buildId}\n`);
    write(join(build, entry), '');
    write(join(build, icon), asset);
    json(join(build, 'ogmpak.json'), {
      v: 1,
      slug: game.slug,
      title: game.title,
      kind: 'ogm',
      profile: 'mini',
      standard: 1,
      sdk: '1.0.0',
      entry,
      logical: { w: 320, h: 240 },
      icon,
      files,
      sizeBytes: asset.length,
    });
    json(join(build, 'game.json'), {
      v: 1,
      buildId,
      gameId,
      slug: game.slug,
      title: game.title,
      version: game.version,
      kind: 'ogm',
      pakSha256: hash(buildId),
      pakSizeBytes: asset.length,
      installedAt: now,
    });
  }

  if (updating || scenario === 'update-offline') {
    const { slug, title } = games[0];
    const buildId = id('bld', 3);
    const sha256 = hash(buildId);
    const gameId = id('g', 1);
    const sizeBytes = 1000;
    const version = '1.3.0';
    const artifact = {
      gameId,
      slug,
      title,
      kind: 'ogm',
      buildId,
      version,
      releaseId: id('rel', 3),
      releaseSeq: 3,
      sha256,
      sizeBytes,
      url: `${apiBase}/devices/me/files/games/${gameId}/${buildId}`,
    };
    json(cache('library.json'), {
      v: 1,
      generatedAt: now,
      target: 'miyoo-mini',
      device: { deviceId, name: 'Miyoo Mini' },
      account: { displayName: 'Kevin' },
      runtime: null,
      games: [artifact],
      checkAfterSec: 300,
    });
    if (updating) {
      // The transport reads this fixture reply through its usual daemon inbox.
      json(join(run, 'net/sync-response.json'), { games: [], profiles: [] });
      write(join(run, 'net/000000000001.res'), 'status=done\nhttp=200\ncurl=0\nbytes=0\n');
      write(join(run, 'net/000000000002.res'), 'status=done\nhttp=200\ncurl=0\nbytes=1000\n');
    }
    if (scenario !== 'library-downloading') {
      const build = cache(`staged/${slug}/${buildId}`);
      cpSync(join(root, 'games', slug, id('bld', 1)), build, { recursive: true });
      json(join(build, '.ok'), { sha256 });
      json(join(build, 'game.json'), {
        v: 1,
        gameId,
        slug,
        title,
        kind: 'ogm',
        buildId,
        version,
        pakSha256: sha256,
        pakSizeBytes: sizeBytes,
        installedAt: now,
      });
    } else {
      write(cache(`downloads/${sha256}.ogmpak.part`), Buffer.alloc(400));
    }
  }

  return { root, run, sys };
}
