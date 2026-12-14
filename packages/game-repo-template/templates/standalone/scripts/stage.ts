import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type { ShimStageFileV1, ShimStageV1 } from '@gm/sdk/shim-core/stage';

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

export type StageConfig = { root: string; out: string };

/** Copies the pinned upstream files into `out`, writing nothing unless every one of them matches. */
export const stage: ShimStageV1<StageConfig> = {
  family: 'standalone-fixture',
  protocolVersion: 1,
  async stage({ root, out }, pins) {
    const verified: (ShimStageFileV1 & { bytes: Uint8Array })[] = [];
    for (const input of pins.inputs) {
      if (normalize(input.path) !== input.path || !input.path.startsWith('upstream/')) {
        throw new Error(`${input.path} is outside upstream/`);
      }
      const bytes = await readFile(join(root, input.path));
      if (sha256(bytes) !== input.sha256) throw new Error(`${input.path} does not match its pin`);
      verified.push({ ...input, bytes });
    }
    for (const file of verified) {
      await mkdir(dirname(join(out, file.path)), { recursive: true });
      await writeFile(join(out, file.path), file.bytes);
    }
    return {
      upstreamVersion: pins.upstreamVersion,
      outputs: verified.map(({ path, sha256 }) => ({ path, sha256 })),
    };
  },
};

export async function sourcePins(root: string) {
  const { upstream } = JSON.parse(await readFile(join(root, 'source.json'), 'utf8')) as {
    upstream: { revision: string; files: Record<string, string> };
  };
  return {
    upstreamVersion: upstream.revision,
    inputs: Object.entries(upstream.files).map(([path, hash]) => ({ path, sha256: hash })),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  await stage.stage({ root, out: join(root, 'generated') }, await sourcePins(root));
}
