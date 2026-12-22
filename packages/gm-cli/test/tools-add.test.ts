import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { validateCard } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import { githubFacts, slugFor } from '../src/tools/card.js';

import { gm, library, tempDir } from './helpers.js';

const XPRITE = 'https://github.com/rhinoc/xprite-phase';
const ID = 't1:ogm-tools/xprite-phase@1';

/** The fixture library with a catalogue, so searches take the catalogue path agents use. */
function catalogued(): string {
  const root = library();
  writeFileSync(
    join(root, 'catalog.json'),
    JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon', vendor: 'Kenney', title: 'Mini Dungeon' }] }),
  );
  return root;
}

function add(root: string, extra: string[] = []) {
  return gm(
    [
      'tools',
      'add',
      XPRITE,
      '--offline',
      '--description',
      'Procedural weather and weathering for 2D pixel art: snow, rain, moss and ember dissolve.',
      '--capability',
      'weather.snow',
      '--capability',
      'vfx.dissolve',
      '--runtime',
      'browser,webgl2',
      '--style',
      'pixel-art',
      '--capability',
      'scene.dungeon',
      '--pack',
      'tiny-swords',
      ...extra,
    ],
    { env: { OGM_ASSETS_ROOT: root } },
  );
}

describe('gm tools add', () => {
  it('accepts the Stylized 3D look and deduplicates legacy look names for tool output', async () => {
    const root = catalogued();
    const added = await add(root, ['--style', 'stylized-3d,simple-low-poly,detailed-low-poly', '--no-index']);
    expect(added.code, added.err.join('\n')).toBe(0);
    const card = JSON.parse(readFileSync(join(root, 'packs/ogm-tools/cards/xprite-phase.card.json'), 'utf8'));
    expect(card.tool.styles).toEqual(['pixel-art', 'stylized-3d', 'detailed-low-poly']);
  });
  // Kevin 2026-11-29: an agent asked for "snow" must find the snow tool through search instead of drawing snow itself.
  it('makes a confirmed MIT tool findable by the plain word for one of its capabilities', async () => {
    const root = catalogued();
    const preview = join(tempDir(), 'preview.png');
    writeFileSync(preview, 'preview');
    const added = await add(root, [
      '--license',
      'MIT',
      '--confirmed-by',
      'kevin (standing words)',
      '--preview',
      preview,
    ]);
    expect(added.code, added.err.join('\n')).toBe(0);
    expect(added.out[0]).toBe(`${ID}  tool/library  measured  MIT  xprite-phase`);

    const card = JSON.parse(readFileSync(join(root, 'packs/ogm-tools/cards/xprite-phase.card.json'), 'utf8'));
    expect(validateCard(card).ok).toBe(true);
    expect(card.tool.capabilities).toEqual(['weather.snow', 'vfx.dissolve', 'scene.dungeon']);
    expect(card.rights.uses).toContain('in-game');
    expect(existsSync(join(root, 'packs/ogm-tools/1/extracted/xprite-phase/LINK.md'))).toBe(true);
    const catalog = JSON.parse(readFileSync(join(root, 'catalog.json'), 'utf8')) as { packs: { id: string }[] };
    expect(catalog.packs.map((pack) => pack.id)).toContain('ogm-tools');

    const snow = await gm(['assets', 'search', 'snow'], { env: { OGM_ASSETS_ROOT: root } });
    expect(snow.out[0]).toContain(ID);
    expect(snow.out[0]).toContain(XPRITE);
    expect(snow.out[0]).toContain('preview=tools/xprite-phase/preview.png');
    // When pack assets fill the page (as hundreds of snow models do on the host), the tool is still named after them.
    const crowded = await gm(['assets', 'search', 'dungeon', '--limit', '1'], { env: { OGM_ASSETS_ROOT: root } });
    expect(crowded.out).toHaveLength(1);
    expect(crowded.out[0]).not.toContain(ID);
    expect(crowded.err).toContain(`tool: ${snow.out[0]}`);
    const json = await gm(['assets', 'search', 'dungeon', '--limit', '1', '--json'], {
      env: { OGM_ASSETS_ROOT: root },
    });
    expect(json.err.some((line) => line.startsWith('tool: '))).toBe(false);
    const tools = await gm(['assets', 'search', '--kind', 'tool'], { env: { OGM_ASSETS_ROOT: root } });
    // The collection card is listed beside its tools, as pack collections are.
    expect(tools.out.map((line) => line.split('  ')[0])).toEqual([ID, 't1:ogm-tools@1']);
  }, 180_000);

  // Same licence rules as packs: nobody confirmed it, so agents see it only when they ask for every use.
  it('keeps an unconfirmed licence at the strict default, out of default searches', async () => {
    const root = catalogued();
    const added = await add(root, ['--license', 'MIT']);
    expect(added.code).toBe(0);
    expect(added.out[1]).toContain('licence not confirmed');
    expect((await gm(['assets', 'search', 'snow'], { env: { OGM_ASSETS_ROOT: root } })).out.join('\n')).not.toContain(
      ID,
    );
    const all = await gm(['assets', 'search', 'snow', '--use', 'all'], { env: { OGM_ASSETS_ROOT: root } });
    expect(all.out[0]).toContain(ID);
  }, 180_000);

  it('records a licence the table has no row for, at the strict default', async () => {
    const root = catalogued();
    expect((await add(root, ['--license', 'Apache-2.0', '--confirmed-by', 'kevin', '--no-index'])).code).toBe(0);
    const card = JSON.parse(readFileSync(join(root, 'packs/ogm-tools/cards/xprite-phase.card.json'), 'utf8'));
    expect(card.license).toBe('Apache-2.0');
    expect(card.status).toBe('measured');
    expect(card.rights.uses).toEqual(['vision-input']);
  }, 180_000);

  it('quarantines a tool with no known licence', async () => {
    const root = catalogued();
    const added = await add(root);
    expect(added.code).toBe(0);
    const card = JSON.parse(readFileSync(join(root, 'packs/ogm-tools/cards/xprite-phase.card.json'), 'utf8'));
    expect(card.status).toBe('quarantined');
    expect(card.rights.uses).toEqual(['vision-input']);
  }, 180_000);

  it('refuses a second card for the same tool and a capability that is not dotted lowercase', async () => {
    const root = catalogued();
    expect((await add(root, ['--no-index'])).code).toBe(0);
    expect((await add(root, ['--no-index'])).code).toBe(2);
    const bad = await gm(
      ['tools', 'add', 'https://github.com/a/b', '--offline', '--description', 'A tool that does things.'],
      { env: { OGM_ASSETS_ROOT: tempDir() } },
    );
    expect(bad.code).toBe(2);
    const badCapability = await add(catalogued(), ['--capability', 'Weather Snow', '--no-index']);
    expect(badCapability.code).toBe(2);
  }, 180_000);
});

describe('tool card helpers', () => {
  it('names a card after the repo', () => {
    expect(slugFor('https://github.com/rhinoc/xprite-phase')).toBe('xprite-phase');
    expect(slugFor('https://github.com/Ttanasart-pt/Pixel-Composer.git')).toBe('pixel-composer');
    expect(slugFor('https://www.materia-ui.com/')).toBe('materia-ui-com');
  });

  it('reads stars, push date, SPDX licence and README from GitHub', async () => {
    const calls: string[] = [];
    const fake = (async (url: string) => {
      calls.push(url);
      if (url.endsWith('/readme')) return new Response('# xprite-phase\n');
      return Response.json({
        name: 'xprite-phase',
        description: 'Weathering for pixel art',
        stargazers_count: 70,
        pushed_at: '2026-11-29T10:00:00Z',
        license: { spdx_id: 'MIT' },
      });
    }) as typeof fetch;
    expect(await githubFacts(XPRITE, fake)).toEqual({
      title: 'xprite-phase',
      description: 'Weathering for pixel art',
      license: 'MIT',
      stars: 70,
      pushed: '2026-11-29',
      readme: '# xprite-phase\n',
    });
    expect(calls).toEqual([
      'https://api.github.com/repos/rhinoc/xprite-phase',
      'https://api.github.com/repos/rhinoc/xprite-phase/readme',
    ]);
    expect(await githubFacts('https://example.com/tool', fake)).toBeUndefined();
  });

  it('drops a GitHub NOASSERTION licence so the caller must read LICENSE', async () => {
    const fake = (async (url: string) =>
      url.endsWith('/readme')
        ? new Response('', { status: 404 })
        : Response.json({ name: 'wfc', license: { spdx_id: 'NOASSERTION' } })) as typeof fetch;
    expect(await githubFacts('https://github.com/mxgmn/WaveFunctionCollapse', fake)).toEqual({ title: 'wfc' });
  });
});
