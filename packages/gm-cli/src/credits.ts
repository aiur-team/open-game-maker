import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { AssetsLock } from '@ogm/contracts/assets';
import { codeCreditsSchema, renderCredits as renderContractCredits } from '@ogm/contracts/credits';

export { renderCredits } from '@ogm/contracts/credits';

export function readGameCodeCredits(gameDir: string): ReturnType<typeof codeCreditsSchema.parse> {
  let raw: string;
  try {
    raw = readFileSync(join(gameDir, 'code-credits.json'), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  let code: ReturnType<typeof codeCreditsSchema.parse>;
  try {
    code = codeCreditsSchema.parse(JSON.parse(raw));
  } catch (error) {
    throw new Error(`code-credits.json is invalid: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }
  return code;
}

export function renderGameCredits(gameDir: string, lock: Pick<AssetsLock, 'assets'>): string {
  return renderContractCredits(lock, readGameCodeCredits(gameDir));
}
