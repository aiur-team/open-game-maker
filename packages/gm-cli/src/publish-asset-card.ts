import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

import type { ResolvedCard } from '@ogm/asset-cards';

/** Copy public card metadata into the staged library without host-only fields. */
export async function writePublishCard(target: string, card: ResolvedCard): Promise<void> {
  const raw = Object.fromEntries(Object.entries(card).filter(([key]) => key !== 'resolved' && key !== 'library_root'));
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, JSON.stringify(raw));
}
