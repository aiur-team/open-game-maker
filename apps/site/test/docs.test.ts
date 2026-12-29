import { fileURLToPath } from 'node:url';
import { run } from '@ogm/gm-cli';
import { describe, expect, it } from 'vitest';
import { cliReference, generatedSections, gmCommands, rolesReference, type GmRun } from '../src/docs/generate.js';
import { checkPages, fillGenerated, HUMAN_WORD_BUDGET, loadPages, parsePage, wordCount } from '../src/docs/pages.js';

const repositoryRoot = fileURLToPath(new URL('../../..', import.meta.url));
const contentRoot = fileURLToPath(new URL('../content/docs/', import.meta.url));

/** A stand-in gm whose help text the test controls, to prove the page follows the CLI rather than a copy of it. */
function fakeGm(commands: Record<string, string>): GmRun {
  return async (argv, { out }) => {
    if (argv.length === 1) {
      out('usage: gm <command>');
      for (const [name, summary] of Object.entries(commands)) out(`  ${name.padEnd(12)}  ${summary}`);
    } else out(`usage: gm ${argv.slice(1).join(' ')} --flag`);
    return 0;
  };
}

describe('CLI reference', () => {
  it('regenerates from gm help, so a new or renamed command reaches the docs without a hand edit', async () => {
    const before = await cliReference(fakeGm({ 'scene pull': 'copy a scene' }));
    const after = await cliReference(fakeGm({ 'scene pull': 'copy a scene', 'scene diff': 'compare revisions' }));
    expect(before).not.toContain('### gm scene diff');
    expect(after).toContain('### gm scene diff');
    expect(after).toContain('usage: gm scene diff --flag');
    expect(after).toContain('[scene](#scene)');
  });

  it('documents every command the real gm lists, each with its own --help', async () => {
    const reference = await cliReference(run);
    const commands = await gmCommands(run);
    expect(commands.length).toBeGreaterThan(10);
    for (const { name } of commands) expect(reference).toContain(`### gm ${name}\n`);
  }, 120_000);

  it('fails the build when a subcommand help errors, rather than publishing a gap', async () => {
    const broken: GmRun = async (argv, io) =>
      argv.length === 1 || argv[1] === 'studio' ? fakeGm({ x: 'y' })(argv, io) : 2;
    await expect(cliReference(broken)).rejects.toThrow(/gm help x exited 2/);
  });
});

describe('published docs', () => {
  it('keep every human page within the word budget, so humans get marketing-length pages', () => {
    const pages = loadPages(contentRoot);
    for (const page of pages.filter((entry) => entry.audience === 'human'))
      expect(wordCount(page.body), page.slug).toBeLessThanOrEqual(HUMAN_WORD_BUDGET);
    expect(() => checkPages(pages)).not.toThrow();
  });

  it('refuses a human page over budget', () => {
    const long = parsePage(
      'human',
      'long',
      `---\ntitle: Long\nsummary: s\nsection: s\norder: 9\n---\n${'word '.repeat(HUMAN_WORD_BUDGET + 1)}`,
    );
    const pages = loadPages(contentRoot);
    expect(() => checkPages([...pages, long])).toThrow(/long\.md has \d+ words/);
  });

  it('rejects a blank article while allowing links like Self-host', () => {
    const pages = loadPages(contentRoot);
    const page = parsePage('agent', 'blank', '---\ntitle: Blank\nsummary: s\nsection: s\norder: 9\n---\n');
    expect(() => checkPages([...pages, page])).toThrow(/blank\.md has no content/);
    expect(() => checkPages(pages)).not.toThrow();
  });

  it('fill every generated section and name no person or private path', async () => {
    const sections = await generatedSections(repositoryRoot, run);
    const pages = loadPages(contentRoot).map((page) => fillGenerated(page, sections));
    for (const page of pages) {
      expect(page.body, page.slug).not.toMatch(/\{\{[\w-]+\}\}/);
      expect(page.body, page.slug).not.toMatch(/\bKevin\b|\/home\/[a-z]|\.ts\.net/);
    }
  }, 120_000);

  it('say "assets" on hand-written pages, never "packs"', () => {
    for (const page of loadPages(contentRoot)) expect(page.body, page.slug).not.toMatch(/\bpacks?\b/i);
  });
});

it('includes runtime and package skills in the generated index', async () => {
  const { skillsReference } = await import('../src/docs/generate.js');
  const reference = skillsReference(repositoryRoot);
  expect(reference).toContain('`gm-assets`');
  expect(reference).toContain('`gm-design-loop`');
  expect(reference).toContain('`gm-audio`');
});

it('keeps unquoted skill names intact when adapting role table prose', () => {
  const roles = rolesReference(fileURLToPath(new URL('../../../skills/gm-core/references/roles.md', import.meta.url)));
  expect(roles).toContain('asset adapters, variants and showcases');
  expect(roles).toContain('gm-pack-adapter');
  expect(roles.match(/^\*\*`area:/gmu)).toHaveLength(7);
  expect(roles.match(/^\| `role:/gmu)).toHaveLength(21);
  expect(roles).not.toContain('gm-asset-adapter');
});

it('renders unsupported heading syntax as text without hanging', async () => {
  const { renderMarkdown } = await import('../src/docs/markdown.js');
  expect(renderMarkdown('#### Deep heading\n##missing space').html).toContain('#### Deep heading ##missing space');
});

it('uses assets in generated skill descriptions while preserving skill names', async () => {
  const { skillsReference } = await import('../src/docs/generate.js');
  const reference = skillsReference(repositoryRoot);
  expect(reference).toContain('`gm-pack-scout`');
  for (const row of reference.split('\n').slice(4)) {
    expect(row.split('|')[2]).not.toMatch(/\bpacks?\b/i);
  }
});
