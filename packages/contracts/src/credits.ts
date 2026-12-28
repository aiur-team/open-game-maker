import { z } from 'zod';

import type { AssetsLock } from './assets.js';

const webUrlSchema = z
  .string()
  .url()
  .refine((value) => /^https?:/.test(value), 'source URL must use http or https');

export const creditSourceSchema = z.strictObject({
  label: z.string().trim().min(1),
  url: webUrlSchema.optional(),
});
export type CreditSource = z.infer<typeof creditSourceSchema>;

/** Normalized legal provenance copied onto every asset lock entry. */
export const assetCreditSchema = z.strictObject({
  pack: z.string().trim().min(1),
  title: z.string().trim().min(1),
  licenseSource: z.string().trim().min(1),
  attribution: z.string().trim().min(1),
  source: creditSourceSchema,
});
export type AssetCredit = z.infer<typeof assetCreditSchema>;

export const creditPackSchema = assetCreditSchema.extend({
  license: z.string().trim().min(1),
  private: z.boolean(),
  aiGenerated: z.boolean().optional(),
  /** Short words for what the pack gave the game ("3D models", "music"), derived from the lock entries it covers. */
  contributes: z.array(z.string().trim().min(1)).optional(),
});
export type CreditPack = z.infer<typeof creditPackSchema>;

export const codeCreditSchema = z.strictObject({
  name: z.string().trim().min(1),
  author: z.string().trim().min(1),
  url: webUrlSchema,
  license: z.string().trim().min(1),
  licenseFile: z.string().trim().min(1),
});
export const codeCreditsSchema = z.array(codeCreditSchema);
export type CodeCredit = z.infer<typeof codeCreditSchema>;

export const creditsDocumentSchema = z.strictObject({
  version: z.literal(1),
  packs: z.array(creditPackSchema),
});
export type CreditsDocument = z.infer<typeof creditsDocumentSchema>;

/** A pack's credit without what each document adds to it: entries that differ here are different credits. */
function creditKey(pack: CreditPack): string {
  const identity: Partial<CreditPack> = { ...pack };
  delete identity.aiGenerated;
  delete identity.contributes;
  return JSON.stringify(identity);
}

/** Every different credit in the documents, once each. A pack credited two ways keeps both, so no author drops out. */
export function collectCreditsDocuments(documents: readonly CreditsDocument[]): CreditsDocument {
  const credits = new Map<string, CreditPack>();
  for (const pack of documents.flatMap((document) => document.packs)) {
    const key = creditKey(pack);
    const previous = credits.get(key);
    const contributes = [...new Set([...(previous?.contributes ?? []), ...(pack.contributes ?? [])])].sort();
    credits.set(key, {
      ...pack,
      ...(previous?.aiGenerated || pack.aiGenerated ? { aiGenerated: true } : {}),
      ...(contributes.length > 0 ? { contributes } : {}),
    });
  }
  return {
    version: 1,
    packs: [...credits.values()].sort(
      (left, right) => left.license.localeCompare(right.license) || left.title.localeCompare(right.title),
    ),
  };
}

/** Merge credit documents into one deterministic row per pack, refusing inconsistent metadata. */
export function mergeCreditsDocuments(documents: readonly CreditsDocument[]): CreditsDocument {
  const merged = collectCreditsDocuments(documents);
  const seen = new Set<string>();
  for (const { pack } of merged.packs) {
    if (seen.has(pack)) throw new Error(`asset pack ${pack} has inconsistent credit metadata`);
    seen.add(pack);
  }
  return merged;
}

/** What one lock entry gave the game, read from its file type, id, path and pack; undefined for an unknown file type. */
export function contributionOf(
  entry: Pick<AssetsLock['assets'][number], 'id' | 'path' | 'meta' | 'credit'>,
): string | undefined {
  const text = `${entry.id} ${entry.path} ${entry.credit?.pack ?? ''}`.replace(/([a-z])([A-Z])/g, '$1 $2');
  const words = new Set(text.toLowerCase().split(/[^a-z0-9]+/));
  const says = (...options: string[]) => options.some((word) => words.has(word));
  const extension = /\.([a-z0-9]+)$/.exec(entry.path.toLowerCase())?.[1] ?? '';
  if (['mp3', 'ogg', 'wav', 'flac', 'm4a', 'aac', 'opus'].includes(extension)) {
    if (says('voice', 'voices', 'voiceover', 'voiceovers', 'voicelines')) return 'voices';
    return says('music', 'jingle', 'jingles', 'sting', 'stings', 'song', 'songs', 'soundtrack', 'soundtracks')
      ? 'music'
      : 'sound effects';
  }
  if (['glb', 'gltf', 'fbx', 'obj', 'vox'].includes(extension)) {
    if (says('anim', 'anims', 'animation', 'animations')) return 'animations';
    return entry.meta?.rig !== undefined ? 'characters' : '3D models';
  }
  if (['png', 'webp', 'jpg', 'jpeg', 'gif', 'svg', 'avif'].includes(extension)) {
    if (entry.meta?.sprite !== undefined || says('sprite', 'sprites', 'spritesheet', 'spritesheets')) return 'sprites';
    return says('vfx', 'particle', 'particles') ? 'effects' : 'art';
  }
  if (['ttf', 'otf', 'woff', 'woff2'].includes(extension)) return 'font';
  return undefined;
}

/** Collapse a lock to one deterministic row per pack, refusing inconsistent metadata. */
export function creditsFromLock(lock: Pick<AssetsLock, 'assets'>, code: readonly CodeCredit[] = []): CreditsDocument {
  return mergeCreditsDocuments([
    {
      version: 1,
      packs: [
        ...lock.assets.map((entry) => {
          if (entry.credit === undefined) throw new Error('asset lock entry is missing credit metadata');
          const contribution = contributionOf(entry);
          return creditPackSchema.parse({
            ...entry.credit,
            license: entry.license,
            private: entry.rights.audience === 'private',
            ...(entry.meta?.generation?.method === 'ai' ? { aiGenerated: true } : {}),
            ...(contribution ? { contributes: [contribution] } : {}),
          });
        }),
        ...code.map((item) =>
          creditPackSchema.parse({
            pack: `code:${JSON.stringify([item.url, item.name, item.author, item.license, item.licenseFile])}`,
            title: item.name,
            attribution: item.author,
            license: item.license,
            licenseSource: item.licenseFile,
            source: { label: item.name, url: item.url },
            private: false,
            contributes: ['code'],
          }),
        ),
      ],
    },
  ]);
}

/** SPDX ids that read as a code. Any other id is shown as it is written, so no licence can drop out. */
const LICENSE_NAMES: Record<string, string> = {
  '0BSD': 'BSD Zero Clause License',
  'Apache-2.0': 'Apache License 2.0',
  'CC0-1.0': 'CC0',
  'GPL-2.0-only': 'GNU GPL 2.0',
  'GPL-3.0-only': 'GNU GPL 3.0',
  ISC: 'ISC License',
  'MPL-2.0': 'Mozilla Public License 2.0',
  'OFL-1.1': 'SIL Open Font License',
  'OGA-BY-3.0': 'OGA-BY 3.0',
  Zlib: 'zlib License',
};

/** The public licences of an SPDX expression in words. Our own `LicenseRef-` ids tell a player nothing: no name. */
function licenseName(expression: string): string | undefined {
  const names = expression
    .replace(/[()]/g, '')
    .split(/ (?:AND|OR) /)
    .filter((id) => !id.startsWith('LicenseRef-'))
    .map((id) => LICENSE_NAMES[id] ?? id.replace(/^CC-([A-Z-]+)-([\d.]+)$/, 'CC $1 $2'));
  return names.join(', ') || undefined;
}

/**
 * `gm assets variant` credits a derivative as `<game>:derived:<pack>+<pack>`, and one made from a derivative repeats the
 * prefix. These are the packs it all came from.
 */
const derivedFrom = ({ pack }: CreditPack) =>
  pack.includes(':derived:') ? pack.split('+').map((id) => id.replace(/^.*:derived:/, '')) : [];

const packName = (id: string) =>
  id
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');

/** One entry on a game's credits page. */
export interface CreditRow {
  pack: string;
  title: string;
  /** What the pack gave the game, such as "3D models" or "music". */
  role: string;
  url?: string;
  maker?: string;
  license?: string;
}

/**
 * The packs as a player reads them, by role and title. A changed pack is left out when every pack it came from has its
 * own entry with the same maker, licence and source, so no credit a licence asks for is lost.
 */
export function creditRows(packs: readonly CreditPack[]): CreditRow[] {
  const listed = new Map(packs.map((pack) => [pack.pack, pack]));
  const roles = new Map(packs.map((pack) => [pack.pack, new Set(pack.contributes)]));
  for (const pack of packs) {
    const originals = derivedFrom(pack).map((id) => listed.get(id));
    const repeats = (original: CreditPack | undefined) =>
      original?.attribution === pack.attribution &&
      original.license === pack.license &&
      (pack.source.url ?? original.source.url) === original.source.url;
    if (originals.length === 0 || !originals.every(repeats)) continue;
    for (const original of originals) pack.contributes?.forEach((role) => roles.get(original!.pack)?.add(role));
    roles.delete(pack.pack);
  }
  return packs
    .filter((pack) => roles.has(pack.pack))
    .map((pack) => {
      const title = derivedFrom(pack).map(packName).join(', ') || pack.title;
      const maker = pack.attribution === 'none required' || pack.attribution === title ? undefined : pack.attribution;
      const role = [...roles.get(pack.pack)!].sort().join(' · ');
      return { pack: pack.pack, title, role, url: pack.source.url, maker, license: licenseName(pack.license) };
    })
    .sort((left, right) => left.role.localeCompare(right.role) || left.title.localeCompare(right.title));
}

/** Markdown checked into game repos and refreshed from the lock on every build. */
export function renderCredits(lock: Pick<AssetsLock, 'assets'>, code: readonly CodeCredit[] = []): string {
  const markdownText = (value: string): string =>
    [...value]
      .map((character) => {
        const code = character.codePointAt(0)!;
        return code <= 0x1f ||
          (code >= 0x7f && code <= 0x9f) ||
          code === 0x061c ||
          code === 0x200e ||
          code === 0x200f ||
          (code >= 0x202a && code <= 0x202e) ||
          (code >= 0x2066 && code <= 0x2069)
          ? '?'
          : character;
      })
      .join('')
      .replace(/[\\`*_[\]<>]/g, '\\$&');
  const generatedByPack = new Map<string, Set<string>>();
  for (const entry of lock.assets) {
    if (entry.credit === undefined || entry.meta?.generation?.method !== 'ai') continue;
    const tools = generatedByPack.get(entry.credit.pack) ?? new Set<string>();
    tools.add(entry.meta.generation.tool);
    generatedByPack.set(entry.credit.pack, tools);
  }
  const byLicense = new Map<string, CreditPack[]>();
  for (const pack of creditsFromLock(lock, code).packs) {
    const group = byLicense.get(pack.license) ?? [];
    group.push(pack);
    byLicense.set(pack.license, group);
  }

  const sections = [...byLicense]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([license, packs]) => {
      const lines = packs.map((pack) => {
        const tools = generatedByPack.get(pack.pack);
        const marker = tools ? ` [AI-generated: ${[...tools].sort().map(markdownText).join(', ')}]` : '';
        const isCode = pack.pack.startsWith('code:');
        const source = isCode ? ` (${pack.source.url})` : '';
        const title = isCode ? markdownText(pack.title) : pack.title;
        const attribution = isCode ? markdownText(pack.attribution) : pack.attribution;
        return `- ${title} — ${attribution}${source} (licence: ${markdownText(pack.licenseSource)})${marker}`;
      });
      const assetPacks = packs.filter((pack) => !pack.pack.startsWith('code:'));
      if (license === 'CC0-1.0' && assetPacks.length > 0) {
        lines.unshift(`- CC0 assets from: ${assetPacks.map((pack) => pack.pack).join(', ')}`);
      }
      return `## ${license}\n${lines.join('\n')}`;
    });
  return `# Credits\n${sections.length === 0 ? '' : `\n${sections.join('\n\n')}\n`}`;
}
