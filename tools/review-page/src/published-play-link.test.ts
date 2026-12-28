import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { publishedPlayLink as contractLink } from '../../../packages/contracts/src/published-play-link.ts';
import type { Card } from './cards.ts';
import { publishedPlayLink } from './published-play-link.ts';

function executable(path: string, code: string): string {
  writeFileSync(path, `#!${process.execPath}\n${code}\n`, { mode: 0o755 });
  return path;
}

function json(path: string, data: unknown): string {
  writeFileSync(path, JSON.stringify(data));
  return path;
}

it('takes the links that the app takes', () => {
  for (const path of [
    'play/demo',
    'live/demo/12',
    'g/g_1?build=b1',
    'demo/build/12bc34',
    'demo/build',
    'demo/join/12bc34',
  ])
    expect(publishedPlayLink(`https://app.example.test/${path}`)).toBe(
      contractLink(`https://app.example.test/${path}`),
    );
  expect(publishedPlayLink('https://app.example.test/demo/build/12bc34')).toBeDefined();
});

it('keeps the draft Play link before merge and uses only the published slice after merge', () => {
  const root = mkdtempSync(join(tmpdir(), 'review-published-play-'));
  const origin = 'https://app.example.test';
  const live = `${origin}/g/game/play?scenario=yard`;
  const pinned = `${origin}/g/game/play?build=old&scenario=yard`;
  const preview = (pr: number) => `${origin}/live/game/${pr}?scenario=yard`;
  const generation = '00000000-0000-0000-0000-000000000000';
  try {
    const merged = join(root, 'merged');
    const gh = executable(
      join(root, 'gh'),
      `import { existsSync } from 'node:fs';
       console.log(process.argv[2] === 'pr' ? JSON.stringify({state: process.argv[4] === '42' && !existsSync(${JSON.stringify(merged)}) ? 'OPEN' : 'MERGED'}) : '[]');`,
    );
    const checker = executable(
      join(root, 'gm'),
      `console.log(JSON.stringify({url:process.argv[4],browser:'webkit',verdict:'pass',sessionRole:'qa',sessionVerified:true,durationMs:60000,generation:'${generation}',viewport:{width:390,height:844,deviceScaleFactor:3,hasTouch:true}}));`,
    );
    const rounds = join(root, 'rounds.jsonl');
    writeFileSync(
      rounds,
      [42, 43, 44, 45, 46, 47, 48, 49]
        .map((pr) =>
          JSON.stringify(
            pr === 48
              ? { key: String(pr), pr, link: pinned }
              : {
                  key: String(pr),
                  pr,
                  preview_url: preview(pr),
                  play: pr < 44 ? live : pr === 49 ? `${origin}/game/build/12bc34` : pinned,
                  link: `${origin}/rounds/${pr}`,
                },
          ),
        )
        .join('\n'),
    );
    const state = join(root, 'state');
    const config = json(join(root, 'config.json'), {
      sources: [
        {
          key: 'core',
          checkout: root,
          repository: 'example/repo',
          gh,
          decideRepo: 'core',
          aiur: executable(join(root, 'aiur'), "console.log('Commands captured')"),
          appPreviewOrigin: origin,
        },
      ],
      mediaRoots: [root],
      feeds: { rounds },
      playLinks: json(join(root, 'play-links.json'), {
        'pack-rounds-43': pinned,
        'pack-rounds-45': live,
        'pack-rounds-46': `${origin}/g/game/play?scenario=different`,
        'pack-rounds-47': `${origin}/g/wrong/play?scenario=yard`,
      }),
      playGate: { command: checker, origins: [origin], storageState: '/private/qa.json' },
      state,
      output: join(root, 'output'),
      artifactUrl: `${origin}/artifact`,
      initialPublished: json(join(root, 'inventory.json'), []),
    });

    const run = (command: string, ...args: string[]) =>
      execFileSync(process.execPath, [resolve('src/cli.ts'), command, config, ...args]);
    run('build');
    const { cards } = JSON.parse(readFileSync(join(state, 'pending.json'), 'utf8')) as { cards: Card[] };
    const byKey = new Map(cards.map((card) => [card.key, card]));
    expect(byKey.get('pack-rounds-42')?.play).toBe(`${preview(42)}&generation=${generation}`);
    expect(byKey.get('pack-rounds-43')?.play).toBe(live);
    expect(byKey.get('pack-rounds-44')).toMatchObject({ playUnchecked: true });
    expect(byKey.get('pack-rounds-44')?.play).toBeUndefined();
    expect(byKey.get('pack-rounds-45')?.play).toBe(live);
    for (const key of ['pack-rounds-46', 'pack-rounds-47', 'pack-rounds-49']) {
      expect(byKey.get(key)).toMatchObject({ playUnchecked: true });
      expect(byKey.get(key)?.play).toBeUndefined();
    }
    expect(byKey.get('pack-rounds-48')).toMatchObject({ playUnchecked: true });
    expect(byKey.get('pack-rounds-48')?.link).toBeUndefined();
    expect(byKey.get('pack-rounds-48')?.appPreview).toBeUndefined();

    run('record', 'version-1');
    writeFileSync(rounds, '');
    writeFileSync(merged, '');
    writeFileSync(join(state, 'picks-at.json'), JSON.stringify({ 'pack-rounds-42': Date.now() }));
    run('build');
    const page = readFileSync(join(root, 'output', 'index.html'), 'utf8');
    expect(page).toContain(live);
    expect(page).not.toContain(preview(42));
    expect(page).not.toContain('"roundPlay":');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);
