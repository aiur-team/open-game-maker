import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';

import type { FakeApiOptions, FakeLibraryInput } from './fake-api.js';

function cliGame(spec: string, index: number): FakeLibraryInput['games'][number] {
  const sequence = String(index + 1);
  const [path, gameId = `g_00000000-0000-4000-8000-${sequence.padStart(12, '0')}`, slug, buildId, version, releaseSeq] =
    spec.split(':');
  if (!path || (version === undefined) !== (releaseSeq === undefined)) {
    throw new Error('Pass --pak <file>[:<gameId>:<slug>:<buildId>:<version>:<releaseSeq>]');
  }
  const gameSlug =
    slug ??
    (basename(path)
      .replace(/(?:-mini)?\.ogmpak$/, '')
      .toLowerCase()
      .match(/[a-z0-9]+/g)
      ?.join('-')
      .slice(0, 64)
      .replace(/-$/, '') ||
      'game');
  return {
    path,
    gameId,
    slug: gameSlug,
    title: gameSlug,
    kind: 'ogm',
    buildId: buildId ?? `bld_${sequence.padStart(26, '0')}`,
    ...(version === undefined
      ? {}
      : {
          releaseId: `rel_${sequence.padStart(26, '0')}`,
          version,
          releaseSeq: Number(releaseSeq),
        }),
  };
}

/** `--tls <dir>` loads the PEM-encoded server.key and server.crt from that directory. */
async function readTls(dir: string) {
  const [key, cert] = await Promise.all([readFile(join(dir, 'server.key')), readFile(join(dir, 'server.crt'))]);
  return { key, cert };
}

export async function parseFakeApiArgs(args: string[]): Promise<Omit<FakeApiOptions, 'faults'>> {
  const { values } = parseArgs({
    args,
    options: {
      host: { type: 'string' },
      port: { type: 'string', default: '0' },
      tls: { type: 'string' },
      runtime: { type: 'string' },
      'runtime-version': { type: 'string' },
      pak: { type: 'string', multiple: true },
      claim: { type: 'string', multiple: true },
      'expired-claim': { type: 'string', multiple: true },
      token: { type: 'string', multiple: true },
    },
  });
  const version = values['runtime-version'];
  if (Boolean(values.runtime) !== Boolean(version)) {
    throw new Error('--runtime and --runtime-version must be supplied together');
  }
  if (!/^\d+$/.test(values.port) || Number(values.port) > 65535) throw new Error('Invalid --port');
  return {
    host: values.host,
    port: Number(values.port),
    tls: values.tls === undefined ? undefined : await readTls(values.tls),
    library: {
      games: (values.pak ?? []).map(cliGame),
      runtime: values.runtime && version ? { path: values.runtime, version } : null,
    },
    deviceTokens: values.token,
    claimTokens: values.claim,
    expiredClaimTokens: values['expired-claim'],
  };
}
