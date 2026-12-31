import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { slugify } from './markdown.js';

/* Agent-docs sections generated from repository sources at build time, so the published reference cannot drift. */

/** `run` from @ogm/gm-cli: the same entry point the gm binary calls. */
export type GmRun = (argv: string[], options: { out: (line: string) => void; err: (line: string) => void }) => Promise<number>;

/** Public docs speak about roles, never about one person. */
export function publicText(text: string): string {
  return text
    .replace(/\bKevin['’]s\b/g, "the creator's")
    .replace(/\bKevin\b/g, 'the creator');
}

function publicProse(text: string): string {
  // Keep literal identifiers and examples intact while using creator-facing terminology in prose.
  return publicText(text).split(/(`[^`]*`|\bgm-[\w-]+)/g).map((part, index) =>
    index % 2 ? part : part.replace(/\bpacks\b/gi, 'assets').replace(/\bpack\b/gi, 'asset'),
  ).join('');
}

function escapeCell(text: string): string {
  return publicProse(text).replaceAll('|', '\\|').replace(/\s+/g, ' ').trim();
}

async function gmLines(gm: GmRun, argv: string[]): Promise<string[]> {
  const lines: string[] = [];
  const errors: string[] = [];
  const code = await gm(argv, { out: (line) => lines.push(publicText(line)), err: (line) => errors.push(line) });
  if (code !== 0) throw new Error(`gm ${argv.join(' ')} exited ${code}: ${errors.join(' ')}`);
  return lines;
}

/** Command names and summaries listed by `gm help` and `gm help studio`. */
export async function gmCommands(gm: GmRun): Promise<{ name: string; summary: string }[]> {
  return [...(await gmLines(gm, ['help'])), ...(await gmLines(gm, ['help', 'studio']))]
    .map((line) => /^ {2}(\S.*?) {2,}(.*)$/.exec(line))
    .filter((match): match is RegExpExecArray => match !== null)
    .map(([, name = '', summary = '']) => ({ name, summary }));
}

export async function cliReference(gm: GmRun): Promise<string> {
  const commands = await gmCommands(gm);
  const groups = new Map<string, string[]>();
  for (const { name } of commands) {
    const group = name.split(' ')[0] ?? name;
    groups.set(group, [...(groups.get(group) ?? []), name]);
  }
  const sections: string[] = [
    `${commands.length} commands, generated from \`gm help\` and \`gm help <command>\`.`,
    '',
    '## Command groups',
    '',
    [...groups.keys()].map((group) => `[${group}](#${slugify(group)})`).join(' · '),
  ];
  for (const [group, names] of groups) {
    sections.push(`## ${group}`);
    for (const name of names) {
      sections.push(`### gm ${name}`, '```text', ...(await gmLines(gm, ['help', ...name.split(' ')])), '```');
    }
  }
  return sections.join('\n');
}

/** Skill frontmatter is one `key: value` per line; descriptions may hold `: `, which strict YAML refuses. */
function frontmatter(path: string): Record<string, string> {
  const match = /^---\n([\s\S]*?)\n---/.exec(readFileSync(path, 'utf8'));
  if (!match) throw new Error(`${path} has no frontmatter`);
  return Object.fromEntries(
    (match[1] ?? '')
      .split('\n')
      .map((line) => /^(\w[\w-]*):\s*(.*)$/.exec(line))
      .filter((entry): entry is RegExpExecArray => entry !== null)
      .map(([, key = '', value = '']) => [key, value.replace(/^(['"])(.*)\1$/, '$2')]),
  );
}

// Legacy source skills with no counterpart in the canonical directory.
const legacySkillSources = ['gm-asset-intake', 'gm-pack-scout', 'gm-pack-watch'];

function skillFiles(repositoryRoot: string): string[] {
  // Runtime skill installations can contain obsolete or private metadata.
  if (existsSync(join(repositoryRoot, '.git'))) {
    const patterns = [':(glob).claude/skills/gm-*/SKILL.md', ':(glob)skills/gm-*/SKILL.md'];
    return execFileSync('git', ['ls-files', '-z', '--', ...patterns], {
      cwd: repositoryRoot,
      encoding: 'utf8',
    }).split('\0').filter(Boolean);
  }
  // In a source archive, only the canonical tree and shipped legacy entries are public sources.
  const canonical = readdirSync(join(repositoryRoot, 'skills'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('gm-'))
    .map((entry) => join('skills', entry.name, 'SKILL.md'));
  const legacy = legacySkillSources.map((name) => join('.claude', 'skills', name, 'SKILL.md'));
  return [...legacy, ...canonical].filter((file) => existsSync(join(repositoryRoot, file)));
}

export function skillsReference(repositoryRoot: string): string {
  const files = skillFiles(repositoryRoot);
  const paths = new Map(files.map((path) => [basename(dirname(path)), path]));
  const rows = [...paths.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, path]) => {
    const meta = frontmatter(join(repositoryRoot, path));
    return `| \`${meta.name}\` | ${escapeCell(meta.description ?? '')} |`;
  });
  return [`${rows.length} skills, generated from skill frontmatter.`, '', '| Skill | Load it when |', '|---|---|', ...rows].join(
    '\n',
  );
}

/** The first pipe table in a Markdown file. */
export function firstTable(path: string): string {
  const lines = readFileSync(path, 'utf8').split('\n');
  const start = lines.findIndex((line) => line.startsWith('|'));
  if (start < 0) throw new Error(`${path} has no table`);
  const end = lines.findIndex((line, index) => index > start && !line.startsWith('|'));
  return lines
    .slice(start, end < 0 ? undefined : end)
    .map(publicProse)
    .join('\n');
}

/** roles.md: each area with the table of its roles. */
export function rolesReference(path: string): string {
  const areas = publicProse(readFileSync(path, 'utf8')).matchAll(/^### (area:[a-z-]+)\n[^|]*((?:^\|.*\n)+)/gm);
  const sections = [...areas].map(([, area, table]) => `**\`${area}\`**\n\n${table!.trimEnd()}`);
  if (sections.length === 0) throw new Error(`${path} has no areas`);
  return sections.join('\n\n');
}

type JsonSchemaEnum = { enum: string[]; description?: string };

export function rightsReference(repositoryRoot: string): string {
  const schema = JSON.parse(
    readFileSync(join(repositoryRoot, 'packages/contracts/schemas/asset-card.schema.json'), 'utf8'),
  ) as {
    $defs: {
      vocab: Record<string, JsonSchemaEnum>;
      rights: { description: string; properties: Record<string, { description?: string; enum?: string[] }> };
      rightsBasis: { description: string; properties: { type: { enum: string[] } } };
    };
  };
  const { vocab, rights, rightsBasis } = schema.$defs;
  const values = (name: string, list: string[], note = '') =>
    `| \`${name}\` | ${list.map((value) => `\`${value}\``).join(', ')} | ${escapeCell(note)} |`;
  return [
    '| Field | Values | Meaning |',
    '|---|---|---|',
    values('uses', vocab.use?.enum ?? [], vocab.use?.description),
    values('audience', vocab.audience?.enum ?? [], 'private: never on a public build or page.'),
    values('redistribution', vocab.redistribution?.enum ?? [], 'none: never leaves the library. in-build: only inside a built game. free: the files may be shared.'),
    values('processing', rights.properties.processing?.enum ?? [], rights.properties.processing?.description),
    values('basis[].type', rightsBasis.properties.type.enum, rightsBasis.description),
    '',
    publicText(rights.description),
  ].join('\n');
}

export function sdkReference(repositoryRoot: string): string {
  const manifest = JSON.parse(readFileSync(join(repositoryRoot, 'packages/sdk/package.json'), 'utf8')) as {
    name: string;
    exports: Record<string, unknown>;
  };
  const entries = Object.keys(manifest.exports)
    .filter((key) => !/\.\w+$/.test(key))
    .map((key) => `- \`${manifest.name}${key === '.' ? '' : key.slice(1)}\``);
  return [`${entries.length} entry points, generated from \`packages/sdk/package.json\`.`, '', ...entries].join('\n');
}

const SKIPPED = new Set(['node_modules', 'dist', 'test-results', 'playwright-report']);

export function templateTree(repositoryRoot: string, template: string): string {
  const root = join(repositoryRoot, 'templates', template);
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      if (SKIPPED.has(name) || name.startsWith('.') || name.endsWith('.tsbuildinfo')) continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else files.push(relative(root, path).split(sep).join('/'));
    }
  };
  walk(root);
  return ['```text', ...files, '```'].join('\n');
}

/** Every `{{name}}` a page may use, mapped to its generated Markdown. */
export async function generatedSections(repositoryRoot: string, gm: GmRun): Promise<Record<string, string>> {
  return {
    cli: await cliReference(gm),
    skills: skillsReference(repositoryRoot),
    roles: rolesReference(join(repositoryRoot, 'skills/gm-core/references/roles.md')),
    ladder: firstTable(join(repositoryRoot, 'skills/gm-design-loop/SKILL.md')),
    'decision-fields': firstTable(join(repositoryRoot, 'skills/gm-core/references/decision-inventory.md')),
    rights: rightsReference(repositoryRoot),
    sdk: sdkReference(repositoryRoot),
    'game-2d': templateTree(repositoryRoot, 'game-2d'),
  };
}
