import { readFileSync } from 'node:fs';

type Content = 'character' | 'environment' | 'item';
type Rule = { packs: string[]; pattern: string; subkind: Content };
const data = JSON.parse(readFileSync(new URL('../data/smallscaleint-content.v1.json', import.meta.url), 'utf8')) as {
  rules: Rule[];
};
const rules = data.rules.map((rule) => ({ ...rule, pattern: new RegExp(rule.pattern, 'i') }));

/** Pack and source path must agree; overlapping or absent evidence remains unknown. */
export function smallscaleintContent(pack: string, path: string): Content | undefined {
  if (!pack.startsWith('smallscaleint-')) return;
  const matches = new Set(
    rules.filter((rule) => rule.packs.includes(pack) && rule.pattern.test(path)).map((rule) => rule.subkind),
  );
  return matches.size === 1 ? [...matches][0] : undefined;
}

/** Repair only the old generator's coarse tile/prop labels, preserving authored subkinds. */
export function smallscaleintCardContent(
  pack: string,
  card: {
    subkind?: string;
    source?: { files: { path: string }[] };
    provenance?: Record<string, { tool?: string; by?: string; locked?: boolean } | undefined>;
  },
): Content | 'unknown' | undefined {
  const tool = card.provenance?.['*'];
  const authored = card.provenance?.subkind;
  if (
    !pack.startsWith('smallscaleint-') ||
    !rules.some((rule) => rule.packs.includes(pack)) ||
    tool?.tool !== 'smallscaleint-layout@0.1' ||
    (!!tool.by && tool.by !== 'code') ||
    tool.locked ||
    authored !== undefined ||
    !['tile', 'prop', 'unknown'].includes(card.subkind ?? '')
  )
    return;
  const files = card.source?.files ?? [];
  const contents = files.map(({ path }) => smallscaleintContent(pack, path));
  const unique = new Set(contents);
  return files.length && !unique.has(undefined) && unique.size === 1 ? contents[0] : 'unknown';
}
