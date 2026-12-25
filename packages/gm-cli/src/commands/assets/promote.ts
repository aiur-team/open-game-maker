import { stat } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';

import {
  CATALOGUE_PROVENANCE_SCHEMA,
  CATALOGUE_RECORD_FILE,
  catalogueFindings,
  resolve as resolveCard,
  rightsExceed,
} from '@ogm/asset-cards';
import { creditForCard, rightsForCard } from '@ogm/asset-cards/lock-entry';
import { validateCard, type AssetProvenanceReceipt, type LockEntry } from '@ogm/contracts';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson, requireAssetsRoot } from '../../context.js';
import { cardTemplate, writeGeneratedAsset } from '../../generated-library.js';
import { readLock } from '../../lock.js';
import { assetFolders } from '../../asset-game-paths.js';
import { inventoryGameSlug } from '../../decision-inventory.js';
import { resolveEntry } from '../../resolve.js';

const HELP = 'gm help assets promote';

/** The card's `generated` block: what made the output, and the record beside it that keeps it reusable. */
function generatedBlock(
  receipt: AssetProvenanceReceipt,
  options: { slug: string; digest: string; game: string; asset: string; ticket: number; verdict: string },
) {
  const producer = [{ name: receipt.producer.name, version: receipt.producer.version ?? 'not recorded' }];
  return {
    made_by: 'ogm' as const,
    method: 'receipt' as const,
    derived_from: receipt.inputs.filter((input) => input.role === 'contributing').map((input) => input.id),
    agent: {
      backend: receipt.model?.provider ?? 'not recorded',
      model: receipt.model?.name ?? 'not recorded',
      effort: 'not recorded',
    },
    skills: receipt.producer.type === 'skill' ? producer : [],
    tools: receipt.producer.type === 'tool' ? producer : [],
    recipe: {
      path: `${options.slug}/${CATALOGUE_RECORD_FILE}`,
      seed: 0,
      parameters: { record_digest: options.digest, source_game: options.game, source_asset: options.asset },
    },
    scores: {},
    ticket: options.ticket,
    created_at: new Date().toISOString(),
    approved_by_creator: true,
    verdict_quote: options.verdict,
  };
}

function requiredFlags(flags: Record<string, unknown>) {
  const cards = typeof flags.cards === 'string' ? flags.cards : undefined;
  const verdict = typeof flags.verdict === 'string' ? flags.verdict.trim() : '';
  const ticket = Number(flags.ticket);
  if (!cards || !verdict || !Number.isInteger(ticket) || ticket < 1)
    throw new UsageError('promotion needs --cards, the creator --verdict and the --ticket', HELP);
  return { cards, verdict, ticket };
}

async function templates(dir: string, entry: LockEntry) {
  const [collection, template] = await Promise.all([
    cardTemplate(join(dir, 'collection.card.json'), HELP),
    cardTemplate(join(dir, 'asset.card.json'), HELP),
  ]);
  const ids = /^t1:([a-z0-9][a-z0-9-]*)@([A-Za-z0-9._-]+)$/.exec(collection.id);
  const slug = ids ? /^t1:[^/]+\/([a-z0-9][a-z0-9-]*)@/.exec(template.id)?.[1] : undefined;
  if (
    !ids ||
    !slug ||
    collection.card_type !== 'collection' ||
    collection.collection_info?.pack_manifest ||
    template.card_type !== 'asset' ||
    template.id !== `t1:${ids[1]}/${slug}@${ids[2]}` ||
    template.collection !== collection.id ||
    template.kind !== entry.provenance?.receipt.output.kind ||
    [collection.status, template.status].some((status) => status === 'quarantined' || status === 'rejected')
  )
    throw new UsageError('card IDs, collection or kind do not match a generated set for this asset', HELP);
  return { collection, template, set: ids[1]!, version: ids[2]!, slug };
}

export const command: GmCommand = {
  name: 'assets promote',
  summary: 'catalogue an approved, granted agent-made asset so other games can reuse it',
  usage: '<t3-id> --cards <dir> --verdict <quote> --ticket <n>',
  example: 'assets promote t3:my-game/art/portrait --cards round/ --verdict "Use it" --ticket 3220',
  flags: {
    cards: { type: 'string', help: 'folder holding the asset.card.json and collection.card.json templates' },
    verdict: { type: 'string', help: "the creator's exact approval" },
    ticket: { type: 'string', help: 'the ticket the asset was approved in' },
  },
  async run(ctx, args, flags) {
    if (args.length !== 1 || !args[0]!.startsWith('t3:')) throw new UsageError('provide one t3: lock id', HELP);
    const { cards, verdict, ticket } = requiredFlags(flags);
    const root = requireAssetsRoot(ctx);
    const { metadata, files, prefix } = assetFolders(ctx.cwd);
    const entry = (await readLock(metadata))?.assets.find((candidate) => candidate.id === args[0]);
    if (!entry) throw new UsageError(`${args[0]} is not in this game's assets.lock.json`, 'gm assets register');
    const game = prefix ? inventoryGameSlug(files, files) : basename(resolve(ctx.cwd));
    const findings = /^[a-z0-9][a-z0-9-]*$/.test(game)
      ? await catalogueFindings(root, game, entry)
      : ['the game folder name cannot carry a rights grant'];
    if (findings.length) {
      for (const detail of findings) ctx.err(`${entry.id}  catalogue  ${detail}. Try: gm assets why ${entry.id}`);
      return EXIT.usage;
    }
    const record = entry.provenance!;
    const located = await resolveEntry(entry, { cwd: files, assetsRoot: root, blobRoot: ctx.blobRoot });
    if (!located.ok) throw new UsageError(located.detail, located.fix);
    const { collection, template, set, version, slug } = await templates(resolve(ctx.cwd, cards), entry);
    const name = basename(entry.path);
    const format = extname(name).slice(1).toLowerCase();
    const base = { ...template };
    for (const key of ['generation', 'generated', 'previews', 'source'] as const) delete base[key];
    const parsed = validateCard({
      ...base,
      previews: {},
      source: {
        files: [
          {
            path: `${slug}/${name}`,
            sha256: `sha256:${entry.sha256}`,
            bytes: (await stat(located.primary)).size,
            format,
            role: 'primary',
          },
        ],
        content_hash: `sha256:${entry.sha256}`,
      },
      generated: generatedBlock(record.receipt, {
        slug,
        digest: record.digest,
        game,
        asset: entry.id,
        ticket,
        verdict,
      }),
      ...(record.receipt.ai_generated ? { generation: { method: 'ai', tool: record.receipt.producer.name } } : {}),
    });
    if (!parsed.ok) throw new UsageError(`invalid promoted card: ${parsed.errors.join('; ')}`, HELP);
    const parent = resolveCard(collection, {});
    const card = resolveCard(parsed.card, { [collection.id]: parent });
    if (card.resolved.license !== entry.license)
      throw new UsageError(
        `card licence must be the record's ${entry.license}`,
        'copy the licence from the lock entry',
      );
    if (rightsExceed(rightsForCard(card, { [collection.id]: parent }), entry.rights))
      throw new UsageError('card rights exceed the recorded rights or omit its credit', 'restrict the card rights');
    if ((card.generation?.method === 'ai') !== record.receipt.ai_generated)
      throw new UsageError('card AI-generated flag must match the receipt', 'remove generation from the collection');
    if (!(await creditForCard(root, card, parent)).credit)
      throw new UsageError('promoted card has no credit metadata', 'record credits on the collection card');
    const collectionText = `${JSON.stringify(collection, null, 2)}\n`;
    const cardText = `${JSON.stringify(parsed.card, null, 2)}\n`;
    await writeGeneratedAsset({
      root,
      set,
      version,
      slug,
      collectionText,
      cardText,
      copies: [{ from: located.primary, to: name, sha256: entry.sha256, changed: 'asset changed during promotion' }],
      texts: [
        {
          to: CATALOGUE_RECORD_FILE,
          text: `${JSON.stringify({ schema: CATALOGUE_PROVENANCE_SCHEMA, game, entry }, null, 2)}\n`,
        },
        { to: 'collection.card.json', text: collectionText },
        { to: 'asset.card.json', text: cardText },
      ],
    });
    if (ctx.json) printJson(ctx, { id: parsed.card.id });
    else ctx.out(parsed.card.id);
    return EXIT.ok;
  },
};
