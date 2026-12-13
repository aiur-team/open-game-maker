import { backfillTaxonomyThumbnails, type CatalogPackInput } from '@ogm/asset-cards';

const [root, packJson] = process.argv.slice(2);
if (!root || !packJson) throw new Error('Missing taxonomy thumbnail worker arguments');
const pack = JSON.parse(packJson) as CatalogPackInput | null;
const report = await backfillTaxonomyThumbnails(root, pack ? { pack } : undefined);
process.stdout.write(`${JSON.stringify(report)}\n`);
