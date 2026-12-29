import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

import { pinDirectory, writePinRecord } from '@ogm/game-repo-template/host-pin-record';
import { pinInstanceManifest } from '@ogm/game-repo-template/instance-pin';
import {
  buildInstance,
  instancePinFiles,
  instancePinRecord,
  NoInstancePackage,
  type BuiltInstance,
} from '@ogm/game-repo-template/instance-pin-build';
import { INSTANCE_PIN } from '@ogm/game-repo-template/instance-pin-record';

import { CommandError, type GmContext } from '../command.js';
import { inScratch } from '../committed-pin.js';
import { cloneAddress } from './repository.js';

export type SharedAdapter = { name: string; built: BuiltInstance; hasSkill: boolean };

const failed = (error: unknown) =>
  new CommandError(`no game created: ${error instanceof Error ? error.message : String(error)}`);

/** A style set's adapter from the main of the instance's shared repository, or null when that has none. */
export async function sharedAdapter(ctx: GmContext, repository: string, set: string): Promise<SharedAdapter | null> {
  const name = `@gm/pack-${set}`;
  try {
    return await inScratch(ctx, INSTANCE_PIN, async (scratch) => {
      const built = await buildInstance({ repository: cloneAddress(repository), packages: [name], scratch });
      const hasSkill = existsSync(join(scratch, 'instance', 'skills', `gm-set-${set}`, 'SKILL.md'));
      return { name, built, hasSkill };
    });
  } catch (error) {
    if (error instanceof NoInstancePackage) return null;
    throw failed(error);
  }
}

/** Vendors the adapter in a new game's folder and records it on this host, as `gm games instance-pin --add` does. */
export function vendorAdapter(ctx: GmContext, gameDir: string, { name, built }: SharedAdapter): void {
  const manifest = join(gameDir, 'package.json');
  try {
    if (existsSync(join(gameDir, 'vendor'))) throw new Error('the template already has a vendor folder');
    const next = pinInstanceManifest(JSON.parse(readFileSync(manifest, 'utf8')), built, [name]);
    for (const { path, content } of instancePinFiles(built, [name])) {
      mkdirSync(dirname(join(gameDir, path)), { recursive: true });
      writeFileSync(join(gameDir, path), content);
    }
    writeFileSync(manifest, `${JSON.stringify(next, null, 2)}\n`);
    writePinRecord(INSTANCE_PIN, pinDirectory(INSTANCE_PIN, ctx.home ?? homedir()), instancePinRecord(built, [name]));
  } catch (error) {
    throw failed(error);
  }
}
