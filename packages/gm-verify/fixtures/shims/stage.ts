import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ShimStageV1 } from '../../../sdk/src/shim-core/stage.js';
import { stageMgbaRuntime } from '../../../sdk/src/shim-mgba/stage.js';
import type { Flavor } from './game.js';

const hash = (content: Uint8Array) => createHash('sha256').update(content).digest('hex');
function independentStage(checkPins: boolean): ShimStageV1<string> {
  return {
    family: 'independent',
    protocolVersion: 1,
    async stage(root, pins) {
      const content = await readFile(join(root, 'runtime.txt'));
      const digest = hash(content);
      if (
        checkPins &&
        (pins.upstreamVersion !== 'fixture@1' ||
          pins.inputs.length !== 1 ||
          pins.inputs[0]?.path !== 'runtime.txt' ||
          pins.inputs[0].sha256 !== digest)
      ) {
        throw new Error('Unsupported synthetic runtime pin');
      }
      await mkdir(join(root, 'public'));
      await writeFile(join(root, 'public/runtime.txt'), content);
      return { upstreamVersion: pins.upstreamVersion, outputs: [{ path: 'runtime.txt', sha256: digest }] };
    },
  };
}

export async function rejectInvalidInput(flavor: Flavor, allowInvalid = false) {
  const root = await mkdtemp(join(tmpdir(), 'ogm-shim-stage-'));
  try {
    let rejected = false;
    if (flavor === 'mgba') {
      // The pinned mGBA stage rejects a changed upstream version before copying any runtime files.
      const packageDir = join(root, 'node_modules/@emulatorjs/emulatorjs');
      await mkdir(packageDir, { recursive: true });
      await writeFile(join(packageDir, 'package.json'), '{"version":"0.0.0"}');
      try {
        await stageMgbaRuntime({
          gameDir: root,
          blobs: { root, ids: [] },
          coreReport: join(root, 'core.json'),
          coreLicense: join(root, 'LICENSE'),
        });
      } catch (error) {
        if (!(error instanceof Error) || !error.message.includes('is not the supported')) throw error;
        rejected = true;
      }
    } else {
      const bytes = new TextEncoder().encode('original synthetic fixture\n');
      await writeFile(join(root, 'runtime.txt'), bytes);
      try {
        await independentStage(!allowInvalid).stage(root, {
          upstreamVersion: 'fixture@1',
          inputs: [{ path: 'runtime.txt', sha256: '0'.repeat(64) }],
        });
      } catch (error) {
        if (!(error instanceof Error) || error.message !== 'Unsupported synthetic runtime pin') throw error;
        rejected = true;
      }
    }
    let outputs = 0;
    if ((await readdir(root)).includes('public')) {
      outputs = (await readdir(join(root, 'public'), { recursive: true })).length;
    }
    return { rejected, outputs };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
