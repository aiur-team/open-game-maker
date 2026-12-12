import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { gm, library, tempDir } from './helpers.js';

const TOOL = 't1:ogm-tools/xprite-phase@1';
const OTHER_TOOL = 't1:ogm-tools/other-snow@1';
const UNCONFIRMED = 't1:ogm-tools/unconfirmed-snow@1';
const UNSPECIFIED_STYLE = 't1:ogm-tools/unspecified-style@1';
const ANY_STYLE = 't1:ogm-tools/any-style@1';

async function setup() {
  const root = tempDir();
  execFileSync('git', ['init', '-q', root]);
  const game = join(root, 'games', 'sample-game');
  mkdirSync(game, { recursive: true });
  writeFileSync(join(game, 'gm.manifest.json'), '{}');
  writeFileSync(
    join(game, 'assets.lock.json'),
    JSON.stringify({ family: 'pixel-art', assets: [{ id: 't1:kenney-pixel-platformer/tiles@1.0' }] }),
  );
  const assets = library();
  writeFileSync(
    join(assets, 'catalog.json'),
    JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon', vendor: 'Kenney' }] }),
  );
  const env = { OGM_ASSETS_ROOT: assets };
  const preview = join(root, 'preview.png');
  writeFileSync(preview, 'preview');
  const add = await gm(
    [
      'tools',
      'add',
      'https://github.com/rhinoc/xprite-phase',
      '--offline',
      '--description',
      'Pixel-art snow and weather effects.',
      '--capability',
      'weather.snow',
      '--runtime',
      'browser',
      '--style',
      'pixel-art',
      '--style',
      'flat-cartoon',
      '--license',
      'MIT',
      '--confirmed-by',
      'kevin',
      '--preview',
      preview,
    ],
    { cwd: root, env },
  );
  expect(add.code, add.err.join('\n')).toBe(0);
  const other = await gm(
    [
      'tools',
      'add',
      'https://github.com/example/other-snow',
      '--offline',
      '--description',
      'Another pixel-art snow tool.',
      '--capability',
      'weather.snow',
      '--runtime',
      'browser',
      '--style',
      'pixel-art',
      '--license',
      'MIT',
      '--confirmed-by',
      'kevin',
    ],
    { cwd: root, env },
  );
  expect(other.code, other.err.join('\n')).toBe(0);
  const unconfirmed = await gm(
    [
      'tools',
      'add',
      'https://github.com/example/unconfirmed-snow',
      '--offline',
      '--description',
      'A snow tool without confirmed rights.',
      '--capability',
      'weather.snow',
      '--runtime',
      'browser',
      '--style',
      'pixel-art',
      '--license',
      'MIT',
    ],
    { cwd: root, env },
  );
  expect(unconfirmed.code, unconfirmed.err.join('\n')).toBe(0);
  for (const [slug, style] of [
    ['unspecified-style', []],
    ['any-style', ['--style', 'any']],
  ] as const) {
    const result = await gm(
      [
        'tools',
        'add',
        `https://github.com/example/${slug}`,
        '--offline',
        '--description',
        'A style-neutral snow tool.',
        '--capability',
        'weather.snow',
        '--runtime',
        'browser',
        '--license',
        'MIT',
        '--confirmed-by',
        'kevin',
        ...style,
      ],
      { cwd: root, env },
    );
    expect(result.code, result.err.join('\n')).toBe(0);
  }
  // Imported cards can declare several tool styles while keeping one scalar catalogue family.
  const otherPath = join(assets, 'packs', 'ogm-tools', 'cards', 'other-snow.card.json');
  const imported = JSON.parse(readFileSync(otherPath, 'utf8'));
  imported.describe.style_family = 'chunky-low-poly';
  imported.tool.styles = ['pixel-art', 'flat-cartoon'];
  writeFileSync(otherPath, JSON.stringify(imported));
  const indexed = await gm(['packs', 'index'], { cwd: root, env });
  expect(indexed.code, indexed.err.join('\n')).toBe(0);
  return { root, game, env };
}

describe('tool discovery inside a game', () => {
  it('finds tools beside a scoped and set-locked game without bypassing explicit filters', async () => {
    const { root, game, env } = await setup();
    expect((await gm(['assets', 'scope', 'include', 'pack', 'kenney-mini-dungeon'], { cwd: game, env })).code).toBe(0);

    const snow = await gm(['assets', 'search', 'snow'], { cwd: game, env });
    expect(snow.code, snow.err.join('\n')).toBe(0);
    expect(snow.out.join('\n')).toContain(TOOL);
    expect(snow.out.join('\n')).toContain(OTHER_TOOL);
    expect([...snow.out, ...snow.err].join('\n')).not.toContain(UNCONFIRMED);
    expect(snow.out.join('\n')).toContain('preview=tools/xprite-phase/preview.png');
    const json = await gm(['assets', 'search', 'snow', '--game', 'sample-game', '--json'], { cwd: root, env });
    expect(json.out.map((line) => JSON.parse(line).id)).toContain(TOOL);
    for (const flag of ['--style', '--family']) {
      const matching = await gm(['assets', 'search', 'snow', flag, 'flat-cartoon'], { cwd: root, env });
      expect(matching.code, matching.err.join('\n')).toBe(0);
      expect(matching.out.join('\n')).toContain(TOOL);
      expect(matching.out.join('\n')).not.toContain(UNSPECIFIED_STYLE);
      expect(matching.out.join('\n')).not.toContain(ANY_STYLE);
      const other = await gm(['assets', 'search', 'snow', flag, 'chunky-low-poly'], { cwd: root, env });
      expect(other.code, other.err.join('\n')).toBe(0);
      expect(other.out.join('\n')).not.toContain(TOOL);
      const any = await gm(['assets', 'search', 'snow', flag, 'any'], { cwd: root, env });
      expect(any.code, any.err.join('\n')).toBe(0);
      expect(any.out.join('\n')).toContain(UNSPECIFIED_STYLE);
      expect(any.out.join('\n')).toContain(ANY_STYLE);
      expect(any.out.join('\n')).toContain(TOOL);
    }
    const specialist = await gm(['assets', 'search', 'snow', '--kind', 'tool/library'], { cwd: game, env });
    expect(specialist.out.join('\n')).toContain(TOOL);
    expect([...specialist.out, ...specialist.err].join('\n')).not.toContain(UNCONFIRMED);
    writeFileSync(join(game, 'assets.lock.json'), JSON.stringify({ family: 'flat-cartoon', assets: [] }));
    for (const flags of [[], ['--kind', 'tool/library']]) {
      const result = await gm(['assets', 'search', 'snow', ...flags], { cwd: game, env });
      expect(result.code, result.err.join('\n')).toBe(0);
      expect(result.out.join('\n')).toContain(OTHER_TOOL);
    }
    writeFileSync(
      join(game, 'assets.lock.json'),
      JSON.stringify({ family: 'pixel-art', assets: [{ id: 't1:kenney-pixel-platformer/tiles@1.0' }] }),
    );
    const otherPack = await gm(['assets', 'search', 'snow', '--pack', 'kenney-mini-dungeon'], { cwd: game, env });
    expect(otherPack.code).toBe(0);
    expect(otherPack.out.join('\n')).not.toContain(TOOL);
    const unsupported = await gm(
      ['assets', 'search', 'snow', '--kind', 'tool/library', '--pack', 'kenney-mini-dungeon'],
      {
        cwd: game,
        env,
      },
    );
    expect(unsupported.code).toBe(2);
    expect(unsupported.err.join('\n')).toContain('--pack requires an ordinary catalogue search');
    const allowed = await gm(['assets', 'search', 'snow', '--allowed'], { cwd: game, env });
    expect(allowed.code, allowed.err.join('\n')).toBe(0);
    expect(allowed.out.join('\n')).not.toContain(TOOL);

    expect(
      (await gm(['assets', 'scope', 'exclude', 'subpack', 'ogm-tools/xprite-phase'], { cwd: game, env })).code,
    ).toBe(0);
    for (const flags of [[], ['--kind', 'tool/library']]) {
      const result = await gm(['assets', 'search', 'snow', ...flags], { cwd: game, env });
      expect(result.code, result.err.join('\n')).toBe(0);
      expect([...result.out, ...result.err].join('\n')).not.toContain(TOOL);
      expect(result.out.join('\n')).toContain(OTHER_TOOL);
    }
    expect((await gm(['assets', 'scope', 'drop', 'subpack', 'ogm-tools/xprite-phase'], { cwd: game, env })).code).toBe(
      0,
    );
    expect((await gm(['assets', 'scope', 'exclude', 'pack', 'ogm-tools'], { cwd: game, env })).code).toBe(0);
    for (const flags of [[], ['--kind', 'tool/library']]) {
      const result = await gm(['assets', 'search', 'snow', ...flags], { cwd: game, env });
      expect(result.code, result.err.join('\n')).toBe(0);
      expect([...result.out, ...result.err].join('\n')).not.toContain(TOOL);
    }

    expect((await gm(['assets', 'allow', TOOL], { cwd: game, env })).code).toBe(0);
    for (const flags of [[], ['--kind', 'tool/library']]) {
      const result = await gm(['assets', 'search', 'snow', '--allowed', ...flags], { cwd: game, env });
      expect(result.code, result.err.join('\n')).toBe(0);
      expect(result.out.join('\n')).toContain(TOOL);
      expect([...result.out, ...result.err].join('\n')).not.toContain(OTHER_TOOL);
    }

    expect((await gm(['assets', 'scope', 'drop', 'pack', 'ogm-tools'], { cwd: game, env })).code).toBe(0);
    expect(
      (await gm(['assets', 'scope', 'include', 'subpack', 'ogm-tools/xprite-phase'], { cwd: game, env })).code,
    ).toBe(0);
    const narrowed = await gm(['assets', 'search', 'snow'], { cwd: game, env });
    expect(narrowed.out.join('\n')).toContain(TOOL);
    expect(narrowed.out.join('\n')).not.toContain(OTHER_TOOL);
    const narrowedSpecialist = await gm(['assets', 'search', 'snow', '--kind', 'tool/library'], { cwd: game, env });
    expect(narrowedSpecialist.out.join('\n')).toContain(TOOL);
    expect(narrowedSpecialist.out.join('\n')).not.toContain(OTHER_TOOL);

    expect((await gm(['assets', 'scope', 'exclude', 'artist', 'ogm'], { cwd: game, env })).code).toBe(0);
    for (const flags of [[], ['--kind', 'tool/library']]) {
      const result = await gm(['assets', 'search', 'snow', ...flags], { cwd: game, env });
      expect(result.code, result.err.join('\n')).toBe(0);
      expect([...result.out, ...result.err].join('\n')).not.toContain(TOOL);
    }
    expect((await gm(['assets', 'scope', 'drop', 'artist', 'ogm'], { cwd: game, env })).code).toBe(0);

    writeFileSync(join(game, 'assets.lock.json'), JSON.stringify({ family: 'flat-cartoon', assets: [] }));
    for (const flags of [[], ['--kind', 'tool/library']]) {
      const result = await gm(['assets', 'search', 'snow', ...flags], { cwd: game, env });
      expect(result.code, result.err.join('\n')).toBe(0);
      expect(result.out.join('\n')).toContain(TOOL);
    }

    writeFileSync(join(game, 'assets.lock.json'), JSON.stringify({ family: 'any', assets: [] }));
    for (const flags of [[], ['--kind', 'tool/library']]) {
      const result = await gm(['assets', 'search', 'snow', ...flags], { cwd: game, env });
      expect(result.code, result.err.join('\n')).toBe(0);
      expect(result.out.join('\n')).toContain(TOOL);
    }

    writeFileSync(join(game, 'assets.lock.json'), JSON.stringify({ family: 'chunky-low-poly', assets: [] }));
    const nested = join(game, 'src');
    mkdirSync(nested);
    for (const cwd of [game, nested]) {
      for (const flags of [[], ['--kind', 'tool/library']]) {
        const result = await gm(['assets', 'search', 'snow', ...flags], { cwd, env });
        expect(result.code, result.err.join('\n')).toBe(0);
        expect(result.out.join('\n')).not.toContain(TOOL);
        expect(result.out.join('\n')).not.toContain(OTHER_TOOL);
      }
    }

    writeFileSync(join(game, 'assets.lock.json'), JSON.stringify({ family: 'pixel-art', assets: [] }));
    unlinkSync(join(env.OGM_ASSETS_ROOT, 'catalog.json'));
    const withoutCatalogue = await gm(['assets', 'search', 'snow'], { cwd: game, env });
    expect(withoutCatalogue.code, withoutCatalogue.err.join('\n')).toBe(0);
    expect(withoutCatalogue.out.join('\n')).toContain(TOOL);
    expect(withoutCatalogue.out.join('\n')).not.toContain(OTHER_TOOL);
    expect((await gm(['assets', 'scope', 'drop', 'subpack', 'ogm-tools/xprite-phase'], { cwd: game, env })).code).toBe(
      0,
    );
    writeFileSync(join(game, 'assets.lock.json'), JSON.stringify({ family: 'chunky-low-poly', assets: [] }));
    const familySearch = ['assets', 'search', 'snow', '--family', 'chunky-low-poly'];
    const sameFamily = await gm(familySearch, { cwd: game, env });
    expect(sameFamily.code, sameFamily.err.join('\n')).toBe(0);
    expect(sameFamily.out.join('\n')).not.toContain(OTHER_TOOL);
    const lineup = await gm([...familySearch, '--any-family', '--reason', 'compare tool styles'], { cwd: game, env });
    expect(lineup.code, lineup.err.join('\n')).toBe(0);
    expect(lineup.out.join('\n')).toContain(OTHER_TOOL);

    writeFileSync(join(game, 'assets.lock.json'), JSON.stringify({ family: 'pixel-art', assets: [] }));
    const automaticWithoutCatalogue = await gm(['assets', 'search', 'snow'], { cwd: game, env });
    expect(automaticWithoutCatalogue.code, automaticWithoutCatalogue.err.join('\n')).toBe(0);
    expect(automaticWithoutCatalogue.out.join('\n')).toContain(TOOL);
    expect(automaticWithoutCatalogue.out.join('\n')).toContain(OTHER_TOOL);
    expect((await gm(['assets', 'scope', 'exclude', 'artist', 'ogm'], { cwd: game, env })).code).toBe(0);
    const excludedWithoutCatalogue = await gm(['assets', 'search', 'snow'], { cwd: game, env });
    expect(excludedWithoutCatalogue.code, excludedWithoutCatalogue.err.join('\n')).toBe(0);
    expect([...excludedWithoutCatalogue.out, ...excludedWithoutCatalogue.err].join('\n')).not.toContain(TOOL);
  }, 180_000);

  it('shows the preview of a recovered tool in results and in the tool hint', async () => {
    const { root, game, env } = await setup();
    const assets = env.OGM_ASSETS_ROOT;
    const toolPath = join(assets, 'packs', 'ogm-tools', 'cards', 'xprite-phase.card.json');
    const tool = JSON.parse(readFileSync(toolPath, 'utf8'));
    tool.legacy_metadata = true;
    tool.tool.capabilities = ['weather.blizzard'];
    writeFileSync(toolPath, JSON.stringify(tool));
    const artPath = join(assets, 'packs', 'kenney-mini-dungeon', 'cards', 'character-orc.card.json');
    const art = JSON.parse(readFileSync(artPath, 'utf8'));
    art.title = 'Blizzard';
    writeFileSync(artPath, JSON.stringify(art));
    const indexed = await gm(['packs', 'index'], { cwd: root, env });
    expect(indexed.code, indexed.err.join('\n')).toBe(0);
    expect((await gm(['assets', 'scope', 'include', 'pack', 'kenney-mini-dungeon'], { cwd: game, env })).code).toBe(0);

    const preview = 'preview=tools/xprite-phase/preview.png';
    const results = await gm(['assets', 'search', 'blizzard', '--kind', 'tool'], { cwd: game, env });
    expect(results.code, results.err.join('\n')).toBe(0);
    expect(results.out.find((line) => line.startsWith(TOOL))).toContain(preview);

    const crowded = await gm(['assets', 'search', 'blizzard', '--limit', '1'], { cwd: root, env });
    expect(crowded.code, crowded.err.join('\n')).toBe(0);
    expect(crowded.out[0]).toContain(art.id);
    expect(crowded.err.find((line) => line.startsWith(`tool: ${TOOL}`))).toContain(preview);

    writeFileSync(join(assets, 'catalog.json'), JSON.stringify({ packs: [] }));
    const toolsOnly = await gm(['packs', 'index'], { cwd: root, env });
    expect(toolsOnly.code, toolsOnly.err.join('\n')).toBe(0);
    const scopedTools = await gm(['assets', 'search', 'blizzard', '--kind', 'tool', '--pack', 'ogm-tools'], {
      cwd: game,
      env,
    });
    expect(scopedTools.code, scopedTools.err.join('\n')).toBe(0);
    expect(scopedTools.out.find((line) => line.startsWith(TOOL))).toContain(preview);
  }, 60_000);

  it('keeps the family lock when naming a one-game repository from a subdirectory', async () => {
    const { root, env } = await setup();
    const solo = join(root, 'solo-game');
    const nested = join(solo, 'src');
    mkdirSync(nested, { recursive: true });
    execFileSync('git', ['init', '-q', solo]);
    writeFileSync(join(solo, 'gm.manifest.json'), '{}');
    writeFileSync(join(solo, 'assets.lock.json'), JSON.stringify({ family: 'chunky-low-poly', assets: [] }));
    const scope = await gm(['assets', 'scope', 'include', 'pack', 'kenney-mini-dungeon'], { cwd: solo, env });
    expect(scope.code, scope.err.join('\n')).toBe(0);

    const result = await gm(['assets', 'search', 'snow', '--game', 'solo-game', '--kind', 'tool'], {
      cwd: nested,
      env,
    });
    expect(result.code, result.err.join('\n')).toBe(0);
    expect(result.out.join('\n')).toContain(ANY_STYLE);
    expect(result.out.join('\n')).not.toContain(TOOL);
  }, 60_000);

  it('discovers tools missing from the catalogue and keeps art search usable with malformed tool metadata', async () => {
    const { root, game, env } = await setup();
    writeFileSync(
      join(env.OGM_ASSETS_ROOT, 'catalog.json'),
      JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon' }] }),
    );
    expect((await gm(['assets', 'scope', 'include', 'pack', 'kenney-mini-dungeon'], { cwd: game, env })).code).toBe(0);
    const indexed = await gm(['packs', 'index'], { cwd: root, env });
    expect(indexed.code, indexed.err.join('\n')).toBe(0);

    const tools = await gm(['assets', 'search', 'snow', '--kind', 'tool', '--pack', 'ogm-tools'], { cwd: game, env });
    expect(tools.code, tools.err.join('\n')).toBe(0);
    expect(tools.out.join('\n')).toContain(TOOL);

    const scope = await gm(['assets', 'scope', 'include', 'pack', 'ogm-tools', '--json'], { cwd: game, env });
    expect(scope.code, scope.err.join('\n')).toBe(0);
    expect(JSON.parse(scope.out.join('\n')).resolved.packs).toEqual(['kenney-mini-dungeon', 'ogm-tools']);

    writeFileSync(join(env.OGM_ASSETS_ROOT, 'packs', 'ogm-tools', 'pack.json'), 'null');
    unlinkSync(join(game, 'assets.lock.json'));

    const result = await gm(['assets', 'search', 'orc', '--kind', 'model'], { cwd: game, env });
    expect(result.code, result.err.join('\n')).toBe(0);
    expect(result.out.join('\n')).toContain('t1:kenney-mini-dungeon/character-orc@2.0');
  }, 60_000);
});
