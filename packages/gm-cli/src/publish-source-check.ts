import { readPublishInventory } from './publish-inventory.js';
import { safePublishTestScript } from './publish-test-script.js';
import { scanReferences, unlisted } from './references.js';

export type SourceRefusal = {
  name:
    | 'asset lock'
    | 'asset references'
    | 'package'
    | 'build recipe'
    | 'build script present'
    | 'test script present'
    | 'test configuration';
  code: 'path' | 'rights';
  detail: string;
};

export function checkPublishScripts(
  scripts: { build?: unknown; test?: unknown } | undefined,
  folder: string,
): SourceRefusal | undefined {
  if (typeof scripts?.build !== 'string' || !scripts.build)
    return { name: 'build script present', code: 'path', detail: `${folder} has no build script` };
  if (typeof scripts?.test !== 'string' || !scripts.test)
    return { name: 'test script present', code: 'path', detail: `${folder} has no game test script` };
}

export function checkPublishTestConfiguration(
  script: string,
  recipe: boolean,
  testBuild: unknown,
): SourceRefusal | undefined {
  if (!/^\s*gm\s+test(?:\s|$)/u.test(script)) return;
  if (recipe && !testBuild)
    return {
      name: 'test configuration',
      code: 'path',
      detail: 'an npm fork using gm test needs an ogm:test-build script',
    };
  if (!safePublishTestScript(script))
    return {
      name: 'test configuration',
      code: 'path',
      detail: 'gm test must use the default dist directory and simple arguments',
    };
}

/** The source checks shared by publish and its offline pre-merge check. */
export async function checkPublishSource(
  game: string,
  listed: boolean,
  instanceAudience: 'public' | 'private',
): Promise<SourceRefusal | undefined> {
  let inventory: Awaited<ReturnType<typeof readPublishInventory>>;
  try {
    inventory = await readPublishInventory(game, listed && instanceAudience === 'private');
  } catch (error) {
    if (error instanceof Error && 'code' in error && typeof error.code === 'string') throw error;
    return {
      name: 'asset lock',
      code: 'path',
      detail: `cannot read game asset lock: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  if (listed && inventory.restricted.length > 0)
    return {
      name: 'asset lock',
      code: 'rights',
      detail: `asset rights prohibit redistribution to this catalogue:\n${inventory.restricted.join('\n')}\nUse assets with redistribution rights, or use private-audience assets on a private instance.`,
    };
  const missing = unlisted(inventory.gameAssetIds, await scanReferences(game));
  if (missing.length)
    return {
      name: 'asset references',
      code: 'path',
      detail: `assets.lock.json does not list assets the code uses:\n${missing.map(({ id, file }) => `${id} (${file})`).join('\n')}\nTry: gm assets use <id>`,
    };
}
