import { join } from 'node:path';
import { inventory } from './inventory.ts';
import { classify } from './classify.ts';
import { checkPage, storeForUrl } from './stores/index.ts';

async function main() {
  const root = process.argv[2];
  if (!root) throw new Error('usage: node dry-run.ts <private assets-local path>');
  const packs = await inventory(join(root, 'packs'), join(root, 'bundles'), join(root, 'inspiration'));
  for (const pack of packs) {
    if (!pack.productUrl || !storeForUrl(pack.productUrl)) {
      console.log(`${pack.id}\tunknown\tno supported public product URL`);
      continue;
    }
    try {
      const found = await checkPage(pack.productUrl);
      const result = classify(pack.ownedVersion, null, found);
      console.log(
        `${pack.id}\t${result.status}\t${pack.ownedVersion ?? '?'} -> ${found.version ?? found.updated ?? '?'}`,
      );
    } catch {
      console.log(`${pack.id}\tunknown\tpublic page unavailable`);
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'inventory failed');
  process.exitCode = 1;
});
