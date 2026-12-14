import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';

import type { AssetCard } from '@ogm/contracts';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson, requireAssetsRoot } from '../../context.js';
import {
  TOOLS_PACK,
  TOOLS_VERSION,
  githubFacts,
  slugFor,
  toolCard,
  toolsCollection,
  type RepoFacts,
  type ToolSubkind,
} from '../../tools/card.js';

const SUBKINDS: ToolSubkind[] = ['library', 'shader', 'generator', 'editor', 'ui-kit', 'technique'];
const RUNTIMES = [
  'browser',
  'node',
  'webgl2',
  'webgpu',
  'three',
  'phaser',
  'react',
  'web-components',
  'godot',
  'unity',
  'csharp',
  'python',
  'desktop-app',
  'none',
] as const;
const STYLES = [
  'chunky-low-poly',
  'detailed-low-poly',
  'simple-low-poly',
  'pixel-art',
  'flat-cartoon',
  'isometric-2d',
  'sketch',
  'photoreal',
  'any',
] as const;
const IMAGE = new Set(['.png', '.webp', '.jpg', '.jpeg', '.gif']);
const USAGE = 'gm tools add <https-url> --capability weather.snow --runtime browser';

const list = (value: unknown): string[] =>
  (Array.isArray(value) ? value : typeof value === 'string' ? [value] : [])
    .flatMap((item: unknown) => (typeof item === 'string' ? item.split(',') : []))
    .map((item) => item.trim())
    .filter(Boolean);
const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

async function atomicWrite(path: string, data: string | Buffer): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = join(dirname(path), `.${basename(path)}.${process.pid}.${randomBytes(5).toString('hex')}.tmp`);
  await writeFile(temporary, data, { flag: 'wx' });
  await rename(temporary, path);
}
const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

/** pack.json, the collection card and the catalog.json row, so the tools collection is listed like any pack. */
async function ensureCollection(root: string, now: Date): Promise<void> {
  const packDir = join(root, 'packs', TOOLS_PACK);
  const cards = await readdir(join(packDir, 'cards')).catch(() => [] as string[]);
  const count = cards.filter((name) => name.endsWith('.card.json')).length;
  const collection = toolsCollection(now);
  const path = join(packDir, 'collection.card.json');
  const existing = existsSync(path) ? (JSON.parse(await readFile(path, 'utf8')) as AssetCard) : undefined;
  const card = existing ?? collection;
  card.collection_info = { ...collection.collection_info!, ...card.collection_info, counts: { tool: count } };
  await atomicWrite(path, json(card));

  const extracted = join(packDir, TOOLS_VERSION, 'extracted');
  const files = (await readdir(extracted, { recursive: true }).catch(() => [] as string[])).filter((name) =>
    extname(name),
  );
  const fileTypes: Record<string, number> = {};
  for (const name of files) fileTypes[extname(name).slice(1)] = (fileTypes[extname(name).slice(1)] ?? 0) + 1;
  const packJson = {
    id: TOOLS_PACK,
    vendor: 'ogm',
    title: 'Tools and code libraries',
    category: 'tools',
    license: card.license,
    requires: [],
    versions: {
      [TOOLS_VERSION]: {
        format: 'curated',
        extracted_files: files.length,
        file_types: fileTypes,
        added: now.toISOString().slice(0, 10),
      },
    },
    current: TOOLS_VERSION,
  };
  const packPath = join(packDir, 'pack.json');
  if (existsSync(packPath)) {
    const old = JSON.parse(await readFile(packPath, 'utf8')) as typeof packJson;
    packJson.versions[TOOLS_VERSION]!.added =
      old.versions?.[TOOLS_VERSION]?.added ?? packJson.versions[TOOLS_VERSION]!.added;
  }
  await atomicWrite(packPath, json(packJson));

  const catalogPath = join(root, 'catalog.json');
  if (!existsSync(catalogPath)) return;
  const catalog = JSON.parse(await readFile(catalogPath, 'utf8')) as { packs?: Record<string, unknown>[] };
  const row = {
    id: TOOLS_PACK,
    vendor: 'ogm',
    title: packJson.title,
    category: 'tools',
    license: card.license,
    version: TOOLS_VERSION,
    path: `packs/${TOOLS_PACK}/${TOOLS_VERSION}/extracted`,
    files: files.length,
    file_types: fileTypes,
    requires: [],
    card: `packs/${TOOLS_PACK}/collection.card.json`,
    card_status: card.status,
    card_id: card.id,
    rights_uses: card.rights?.uses ?? [],
    asset_cards: count,
  };
  const packs = (catalog.packs ?? []).filter((pack) => pack.id !== TOOLS_PACK);
  packs.push(row);
  packs.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  await atomicWrite(catalogPath, json({ ...catalog, packs }));
}

export const command: GmCommand = {
  name: 'tools add',
  summary: 'catalogue a tool or code library from its link, so asset searches find it',
  usage: '<https-url> --capability <a.b> [--capability …] --runtime <runtime> [options]',
  example:
    'tools add https://github.com/rhinoc/xprite-phase --capability weather.snow --runtime browser --style pixel-art',
  flags: {
    capability: {
      type: 'string',
      multiple: true,
      help: 'what it can do, dotted lowercase (weather.snow, vfx.dissolve); repeat',
    },
    runtime: { type: 'string', multiple: true, help: `where it runs (${RUNTIMES.join(', ')}); repeat` },
    style: { type: 'string', multiple: true, help: 'style family its output fits (pixel-art, any…); repeat' },
    pack: { type: 'string', multiple: true, help: 'pack id it is known to work with; repeat' },
    subkind: { type: 'string', default: 'library', help: SUBKINDS.join(', ') },
    title: { type: 'string', help: 'card title (default: the repo name)' },
    description: { type: 'string', help: 'one line on what it does (default: the repo description)' },
    note: { type: 'string', help: "why it is interesting, in the creator's words when he gave them" },
    demo: { type: 'string', help: 'demo page URL' },
    npm: { type: 'string', help: 'npm package name' },
    call: { type: 'string', help: 'the smallest working call, or the steps to port it' },
    license: { type: 'string', help: 'SPDX id when the repo reports none (read its LICENSE file first)' },
    'confirmed-by': { type: 'string', help: 'who confirmed the licence; without it only the strict default applies' },
    preview: { type: 'string', help: 'local image to show on the card' },
    offline: { type: 'boolean', default: false, help: 'skip the GitHub lookup' },
    'no-index': { type: 'boolean', default: false, help: 'write the card without rebuilding the search index' },
  },
  async run(ctx, args, flags) {
    const root = requireAssetsRoot(ctx);
    const url = args[0];
    if (!url || args.length !== 1 || !/^https:\/\/[^\s]+$/.test(url)) throw new UsageError('give one https URL', USAGE);
    const capabilities = list(flags.capability);
    if (!capabilities.length) throw new UsageError('name at least one --capability', USAGE);
    const runtime = list(flags.runtime);
    if (!runtime.length || runtime.some((value) => !(RUNTIMES as readonly string[]).includes(value)))
      throw new UsageError(`--runtime must be one of ${RUNTIMES.join(', ')}`, USAGE);
    const styles = list(flags.style);
    if (styles.some((value) => !(STYLES as readonly string[]).includes(value)))
      throw new UsageError(`--style must be one of ${STYLES.join(', ')}`, USAGE);
    const subkind = String(flags.subkind) as ToolSubkind;
    if (!SUBKINDS.includes(subkind)) throw new UsageError(`--subkind must be one of ${SUBKINDS.join(', ')}`, USAGE);

    const slug = slugFor(url);
    const packDir = join(root, 'packs', TOOLS_PACK);
    const cardPath = join(packDir, 'cards', `${slug}.card.json`);
    if (existsSync(cardPath))
      throw new UsageError(`a tool card for ${slug} exists`, `edit packs/${TOOLS_PACK}/cards/${slug}.card.json`);

    let facts: RepoFacts = {};
    if (flags.offline !== true) {
      try {
        facts = (await githubFacts(url)) ?? {};
      } catch (error) {
        ctx.err(`GitHub lookup failed (${(error as Error).message}); writing the card from the flags`);
      }
    }
    const title = text(flags.title) ?? facts.title ?? slug;
    const description = text(flags.description) ?? facts.description;
    if (!description || description.length < 10)
      throw new UsageError('no description (the repo has none)', `${USAGE} --description "<what it does>"`);

    const now = new Date();
    const sourceName = facts.readme ? 'README.md' : 'LINK.md';
    const sourceBytes = Buffer.from(facts.readme ?? `# ${title}\n\n${url}\n\n${description}\n`, 'utf8');
    const sourcePath = `${slug}/${sourceName}`;
    let thumb: string | undefined;
    const preview = text(flags.preview);
    if (preview) {
      const extension = extname(preview).toLowerCase();
      if (!IMAGE.has(extension)) throw new UsageError('--preview must be an image', `${USAGE} --preview shot.png`);
      thumb = `tools/${slug}/preview${extension}`;
    }
    let card: AssetCard;
    try {
      card = toolCard({
        url,
        slug,
        title,
        description,
        subkind,
        capabilities,
        runtime: runtime as never,
        styles: styles as never,
        packs: list(flags.pack),
        note: text(flags.note),
        demo: text(flags.demo) ?? facts.homepage,
        npm: text(flags.npm),
        call: text(flags.call),
        license: text(flags.license) ?? facts.license,
        confirmedBy: text(flags['confirmed-by']),
        stars: facts.stars,
        pushed: facts.pushed,
        source: { path: sourcePath, bytes: sourceBytes },
        thumb,
        now,
      });
    } catch (error) {
      throw new UsageError((error as Error).message, USAGE);
    }
    await atomicWrite(join(packDir, TOOLS_VERSION, 'extracted', ...sourcePath.split('/')), sourceBytes);
    if (preview && thumb) {
      await mkdir(join(root, 'tools', slug), { recursive: true });
      await copyFile(resolve(ctx.cwd, preview), join(root, ...thumb.split('/')));
    }
    await atomicWrite(cardPath, json(card));
    await ensureCollection(root, now);

    if (flags['no-index'] !== true) {
      const { command: index } = await import('../packs/index.js');
      const code = await index.run({ ...ctx, json: false, out: () => {} }, [], {});
      if (code !== EXIT.ok) return code;
    }
    ctx.emit('tools.add', { id: card.id, status: card.status, license: card.license });
    if (ctx.json) printJson(ctx, card);
    else {
      ctx.out(`${card.id}  tool/${subkind}  ${card.status}  ${card.license}  ${card.title}`);
      if (!card.rights?.uses.includes('in-game'))
        ctx.out(
          card.license === 'NOASSERTION'
            ? 'licence unknown: quarantined until a licence is recorded (--license after reading LICENSE)'
            : 'licence not confirmed or not in the licence table: only the strict default applies (search with --use all)',
        );
    }
    return EXIT.ok;
  },
};
