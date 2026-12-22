import { describe, expect, it } from 'vitest';

import {
  contributionOf,
  creditsFromLock,
  mergeCreditsDocuments,
  renderCredits,
  type AssetsLock,
} from '../src/index.js';

it('keeps code credits for the same source with different game-local licence paths', () => {
  const code = { name: 'Library', author: 'Author', url: 'https://example.test/library', license: 'MIT' };
  const one = creditsFromLock({ assets: [] }, [{ ...code, licenseFile: 'vendor/LICENSE' }]);
  const two = creditsFromLock({ assets: [] }, [{ ...code, licenseFile: 'src/LICENSE' }]);
  expect(
    mergeCreditsDocuments([one, two])
      .packs.map((pack) => pack.licenseSource)
      .sort(),
  ).toEqual(['src/LICENSE', 'vendor/LICENSE']);
});

it('does not describe CC0 code as an asset pack', () => {
  const text = renderCredits({ assets: [] }, [
    {
      name: 'Example',
      author: 'Author',
      url: 'https://example.test/code',
      license: 'CC0-1.0',
      licenseFile: 'LICENSE',
    },
  ]);
  expect(text).toContain('Example — Author');
  expect(text).not.toContain('CC0 assets from:');
  expect(text).not.toContain('code:');
});

it('escapes markup in code attribution', () => {
  const text = renderCredits({ assets: [] }, [
    {
      name: '<shader>',
      author: 'A_B',
      url: 'https://example.test/code',
      license: 'MIT',
      licenseFile: 'LICENSE',
    },
  ]);
  expect(text).toContain('\\<shader\\> — A\\_B');
});

function entry(overrides: Partial<AssetsLock['assets'][number]> = {}): AssetsLock['assets'][number] {
  return {
    id: 't1:example-pack/hero@1',
    sha256: 'a'.repeat(64),
    path: 'hero.png',
    source: 'library',
    license: 'CC-BY-4.0',
    rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: 'Example Artist' },
    credit: {
      pack: 'example-pack',
      title: 'Example Pack',
      licenseSource: 'License.txt',
      attribution: 'Example Artist',
      source: { label: 'Example', url: 'https://example.test/source' },
    },
    added: '2026-11-02',
    ...overrides,
  };
}

describe('asset credits', () => {
  it('deduplicates a pack and renders attribution under its licence', () => {
    const lock = { assets: [entry(), entry({ id: 't1:example-pack/tree@1', path: 'tree.png' })] };

    expect(creditsFromLock(lock).packs).toHaveLength(1);
    expect(renderCredits(lock)).toContain('## CC-BY-4.0\n- Example Pack — Example Artist (licence: License.txt)');
  });

  it('renders the typed AI generation marker in game credits', () => {
    const lock = {
      assets: [
        entry(),
        entry({
          id: 't1:example-pack/generated-tree@1',
          path: 'generated-tree.png',
          meta: { generation: { method: 'ai', tool: 'Krea 2 Turbo + pixel-art LoRA' } },
        }),
      ],
    };
    expect(creditsFromLock(lock).packs[0]).toMatchObject({ aiGenerated: true });
    expect(renderCredits(lock)).toContain('[AI-generated: Krea 2 Turbo + pixel-art LoRA]');
  });

  it('escapes Markdown syntax in an AI tool label', () => {
    const lock = {
      assets: [entry({ meta: { generation: { method: 'ai', tool: '[tool](https://example.invalid)' } } })],
    };
    expect(renderCredits(lock)).toContain('[AI-generated: \\[tool\\](https://example.invalid)]');
  });

  it('neutralizes bidirectional controls in an AI tool label', () => {
    const lock = {
      assets: [entry({ meta: { generation: { method: 'ai', tool: 'before\u200eafter' } } })],
    };
    expect(renderCredits(lock)).toContain('[AI-generated: before?after]');
  });

  it('refuses missing or inconsistent metadata instead of publishing partial credits', () => {
    expect(() => creditsFromLock({ assets: [entry({ credit: undefined })] })).toThrow('missing credit metadata');
    expect(() =>
      creditsFromLock({
        assets: [
          entry(),
          entry({
            id: 't1:example-pack/tree@1',
            credit: { ...entry().credit!, attribution: 'Someone else' },
          }),
        ],
      }),
    ).toThrow('inconsistent credit metadata');
  });

  it('merges matching build documents and rejects inconsistent pack records', () => {
    const pack = creditsFromLock({ assets: [entry()] }).packs[0]!;

    expect(
      mergeCreditsDocuments([
        { version: 1, packs: [pack] },
        { version: 1, packs: [pack] },
      ]).packs,
    ).toEqual([pack]);
    expect(() =>
      mergeCreditsDocuments([
        { version: 1, packs: [pack] },
        { version: 1, packs: [{ ...pack, attribution: 'Someone else' }] },
      ]),
    ).toThrow('inconsistent credit metadata');
  });

  // The all-games credits list merges every game's build. Two games that ship the same font from their own folders
  // must not turn the whole list into an error; a different author or licence still must.
  it('merges one pack credited by two games from different licence paths', () => {
    const pack = creditsFromLock({ assets: [entry()] }).packs[0]!;
    const merged = mergeCreditsDocuments([
      { version: 1, packs: [{ ...pack, licenseSource: 'src/ui/fonts/OFL.txt' }] },
      { version: 1, packs: [{ ...pack, licenseSource: 'design/ui/assets/OFL.txt' }] },
    ]).packs;
    expect(merged).toEqual([{ ...pack, licenseSource: 'design/ui/assets/OFL.txt' }]);
    expect(() =>
      mergeCreditsDocuments([
        { version: 1, packs: [{ ...pack, licenseSource: 'a/OFL.txt' }] },
        { version: 1, packs: [{ ...pack, licenseSource: 'b/OFL.txt', license: 'MIT' }] },
      ]),
    ).toThrow('inconsistent credit metadata');
  });

  // A game's credits roll is built from its lock, so every pack the lock uses appears once, with the lock's own link and
  // licence and the words for what its files gave the game. A hand-written list would drift from the inventory.
  it('rolls one credit per pack in the lock, with its link, licence and contribution', () => {
    const music = {
      pack: 'tune-pack',
      title: 'Tune Pack',
      licenseSource: 'LICENSE',
      attribution: 'Tune Maker',
      source: { label: 'Tune Maker', url: 'https://example.test/tunes' },
    };
    const lock = {
      assets: [
        entry(),
        entry({ id: 't1:example-pack/castle@1', path: 'models/castle.glb' }),
        entry({ id: 't1:example-pack/sprites/hero@1', path: 'hero-sheet.png' }),
        entry({ id: 't1:tune-pack/music/theme@1', path: 'theme.ogg', license: 'CC0-1.0', credit: music }),
        entry({ id: 't1:tune-pack/sfx/click@1', path: 'click.ogg', license: 'CC0-1.0', credit: music }),
        entry({ id: 't1:tune-pack/fonts/round@1', path: 'round.woff2', license: 'CC0-1.0', credit: music }),
      ],
    };
    const code = [
      { name: 'Shader', author: 'Coder', url: 'https://example.test/code', license: 'MIT', licenseFile: 'LICENSE' },
    ];

    const packs = creditsFromLock(lock, code).packs;

    expect(packs.map((pack) => pack.pack).sort()).toEqual(
      [
        ...new Set(lock.assets.map((item) => item.credit!.pack)),
        packs.find((pack) => pack.title === 'Shader')!.pack,
      ].sort(),
    );
    for (const item of lock.assets) {
      expect(packs.find((pack) => pack.pack === item.credit!.pack)).toMatchObject({
        license: item.license,
        source: item.credit!.source,
      });
    }
    expect(Object.fromEntries(packs.map((pack) => [pack.title, pack.contributes]))).toEqual({
      'Example Pack': ['3D models', 'art', 'sprites'],
      'Tune Pack': ['font', 'music', 'sound effects'],
      Shader: ['code'],
    });
  });

  it('names voices, animations and effects, and gives no words to an unknown file type', () => {
    const contribution = (id: string, path: string) => contributionOf({ id, path });
    expect(contribution('t3:game/voice/hero.hi', 'voice/hero.hi.mp3')).toBe('voices');
    expect(contribution('t3:game/anim/rig', 'rig.glb')).toBe('animations');
    expect(
      contributionOf({
        id: 't3:game/model/hero',
        path: 'hero.glb',
        meta: { rig: { rig_type: 'humanoid', rig_id: 'rig:0123456789ab', joint_count: 20 } },
      }),
    ).toBe('characters');
    expect(
      contributionOf({
        id: 't3:game/audio/mystic',
        path: 'mystic.mp3',
        credit: { ...entry().credit!, pack: 'x:derived:kenney-music-loops' },
      }),
    ).toBe('music');
    expect(contribution('t3:game/image/vfx/star', 'star.png')).toBe('effects');
    expect(contribution('t3:game/data/level', 'level.json')).toBeUndefined();
    // Whole words only: a pack named for animated characters still gave models, and a "blasting" sound is no sting.
    expect(contribution('t1:kenney-animated-characters/hero@1', 'hero.glb')).toBe('3D models');
    expect(contribution('t1:sfx/blasting@1', 'blasting.ogg')).toBe('sound effects');
    expect(contribution('t1:kenney-voiceover-pack/hello@1', 'hello.ogg')).toBe('voices');
    expect(contribution('t1:pack/Spritesheets/hero@1', 'Spritesheets/hero.png')).toBe('sprites');
    expect(contribution('t3:game/audio/battle', 'battleMusic.ogg')).toBe('music');
  });

  it('unions what a pack contributed across build documents', () => {
    const pack = creditsFromLock({ assets: [entry()] }).packs[0]!;
    expect(
      mergeCreditsDocuments([
        { version: 1, packs: [{ ...pack, contributes: ['art'] }] },
        { version: 1, packs: [{ ...pack, contributes: ['music', 'art'] }] },
      ]).packs[0]!.contributes,
    ).toEqual(['art', 'music']);
  });
});
