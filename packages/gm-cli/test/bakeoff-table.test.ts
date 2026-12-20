import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { testTempDir as tempDir } from '../../../scripts/test/temp-directories.js';
import type { GmContext } from '../src/command.js';
import { command } from '../src/commands/bakeoff/table.js';

/* Kevin 2026-12-19: every bake-off arm reports "model, tools, time, tokens, cost, and labeling the tools so agents and
   the reviewer has a sense of trade offs". The table builder is the only thing that writes those numbers onto the card,
   so it must refuse an arm that leaves one out rather than render a card without cost or labels. */
const trellis = {
  arm: 'trellis',
  status: 'ok',
  model: 'fal-ai/trellis/multi',
  tools: [
    {
      name: 'fal TRELLIS',
      version: 'v1 multi',
      source: 'https://fal.ai/models/fal-ai/trellis/multi',
      labels: {
        where: 'cloud',
        price: 'paid 0.02 USD/call',
        licence: 'MIT',
        needs_account: "yes: Kevin's fal",
        needs_key: 'yes: FAL_KEY (host)',
        gpu: 'none',
        ai_generated: true,
      },
    },
  ],
  wall_time_s: 95,
  active_time_s: 40,
  tokens: { input: 12000, output: 900, cached: 30000 },
  cost_usd: { usd: 0.02, basis: 'api', source: 'fal ledger' },
  outputs: [
    { path: 'out/boss.png', format: 'png', access: 'editable', card: true },
    { path: 'out/boss.glb', format: 'glb', access: 'editable' },
  ],
  tradeoffs: 'best silhouette, cloud, $0.02',
};
const codex = {
  arm: 'codex-code',
  status: 'ok',
  model: 'gpt-6.1-terra medium',
  tools: [
    {
      name: 'Blender',
      version: '4.3',
      source: 'https://www.blender.org',
      labels: {
        where: 'local',
        price: 'free',
        licence: 'GPL-3.0-or-later',
        needs_account: 'no',
        needs_key: 'no',
        gpu: 'NUC',
        ai_generated: false,
      },
    },
  ],
  wall_time_s: 1500,
  active_time_s: 600,
  tokens: { input: 2_400_000, output: 40_000, cached: 1_900_000 },
  cost_usd: { usd: 1.4, basis: 'subscription', source: 'codex rollout', weekly_window_pct: 2 },
  outputs: [{ path: 'out/boss.png', format: 'png', access: 'editable', card: true }],
  tradeoffs: 'fastest, primitives only, no UV texture',
};
const tripo = {
  arm: 'tripo',
  status: 'needs-kevin',
  reason: 'needs a Tripo account',
  model: 'tripo3d/h3.1/multiview-to-3d',
  tools: [{ ...trellis.tools[0], name: 'Tripo', version: 'H3.1', source: 'https://www.tripo3d.ai' }],
  cost_usd: { usd: 0.3, basis: 'quote', source: 'fal pricing page' },
};

function bakeoff(arms: Record<string, unknown>[], budget = 2) {
  const dir = tempDir('gm-bakeoff-');
  writeFileSync(join(dir, 'bakeoff.json'), JSON.stringify({ title: 'Goblin boss', budget_usd: budget }));
  for (const arm of arms) {
    mkdirSync(join(dir, String(arm.arm)));
    writeFileSync(join(dir, String(arm.arm), 'arm.json'), JSON.stringify(arm));
  }
  return dir;
}

async function table(dir: string, flags: Record<string, unknown> = {}) {
  const out: string[] = [];
  const ctx = { cwd: dir, json: false, out: (line: string) => out.push(line) } as GmContext;
  try {
    return { code: await command.run(ctx, [dir], flags), out: out.join('\n'), error: '' };
  } catch (error) {
    return { code: 1, out: out.join('\n'), error: (error as Error).message };
  }
}

it('puts model, labelled tools, time, tokens, cost and the trade-off on every arm, with a total spend line', async () => {
  const result = await table(bakeoff([trellis, codex, tripo]));
  expect(result.error).toBe('');
  expect(result.out).toContain(
    "| trellis | ok | fal-ai/trellis/multi · fal TRELLIS v1 multi [cloud] [paid 0.02 USD/call] [MIT] [gpu none] [account Kevin's fal] [key FAL_KEY (host)] [ai-generated] · 1m35s wall, 40s active · 12k in / 900 out / 30k cached · $0.02 · best silhouette, cloud, $0.02 |",
  );
  expect(result.out).toContain(
    '25m wall, 10m active · 2.4M in / 40k out / 1.9M cached · $1.40 est. (2% weekly window)',
  );
  expect(result.out).toContain('| tripo | needs-kevin | NEEDS-KEVIN: needs a Tripo account');
  expect(result.out).toContain(
    'Spend: $0.02 of $2.00 budget · $1.40 API-equivalent est. on subscriptions · $0.30 more needs Kevin',
  );
});

it.each([
  ['model', (arm: Record<string, unknown>) => ({ ...arm, model: undefined }), 'trellis: model'],
  [
    'tool labels',
    (arm: Record<string, unknown>) => ({
      ...arm,
      tools: [{ ...trellis.tools[0], labels: { ...trellis.tools[0]!.labels, licence: undefined } }],
    }),
    'trellis: tools.0.labels.licence',
  ],
  ['wall time', (arm: Record<string, unknown>) => ({ ...arm, wall_time_s: undefined }), 'trellis: wall_time_s'],
  ['tokens', (arm: Record<string, unknown>) => ({ ...arm, tokens: undefined }), 'trellis: tokens'],
  ['cost', (arm: Record<string, unknown>) => ({ ...arm, cost_usd: undefined }), 'trellis: cost_usd'],
])('refuses an arm without its %s', async (_field, drop, message) => {
  const result = await table(bakeoff([drop(trellis), codex]));
  expect(result.code).toBe(1);
  expect(result.error).toContain(message);
});

it('refuses a subscription cost without the weekly window and tokens "n/a" on a model step', async () => {
  const result = await table(
    bakeoff([{ ...codex, cost_usd: { usd: 1, basis: 'subscription', source: 'codex' }, tokens: 'n/a' }]),
  );
  expect(result.error).toContain('weekly_window_pct');
  expect(result.error).toContain('tokens are "n/a" only');
});

it('keeps a failed arm in view: an arm folder without arm.json or a failure without a reason is refused', async () => {
  const dir = bakeoff([trellis, { ...codex, status: 'failed' }]);
  mkdirSync(join(dir, 'silent'));
  const result = await table(dir);
  expect(result.error).toContain('codex-code: reason a failed arm needs a reason');
  expect(result.error).toContain('silent: arm.json is missing');
});

it('refuses a table whose real spend passed the bake-off budget', async () => {
  const result = await table(bakeoff([trellis], 0));
  expect(result.error).toContain('passed the bake-off budget 0 USD');
});

function withMedia(dir: string, ...arms: string[]) {
  for (const arm of arms) {
    mkdirSync(join(dir, arm, 'out'), { recursive: true });
    writeFileSync(join(dir, arm, 'out/boss.png'), 'png');
  }
  return dir;
}

it('writes one card with each arm’s media labelled by its metrics row', async () => {
  const dir = withMedia(bakeoff([trellis, codex, tripo]), 'trellis', 'codex-code');
  const result = await table(dir, { card: 'card.json' });
  expect(result.error).toBe('');
  const card = JSON.parse(readFileSync(join(dir, 'card.json'), 'utf8')) as {
    media: { file: string; label: string }[];
    options: string[];
    notes: string;
    ai_generated: boolean;
  };
  expect(card.media.map((m) => m.file)).toEqual([
    join(dir, 'codex-code/out/boss.png'),
    join(dir, 'trellis/out/boss.png'),
  ]);
  expect(card.media[1]!.label).toMatch(/^trellis · fal-ai\/trellis\/multi · .* · \$0\.02 · best silhouette/u);
  expect(card.options).toEqual(['codex-code', 'trellis']);
  expect(card.notes).toContain('Spend: $0.02 of $2.00 budget');
  expect(card.ai_generated).toBe(true);
});

it('refuses a card on which an ok arm would show no media', async () => {
  const dir = withMedia(
    bakeoff([trellis, { ...codex, outputs: [{ path: 'out/boss.glb', format: 'glb', access: 'editable' }] }]),
    'trellis',
  );
  const missing = await table(bakeoff([trellis]), { card: 'card.json' });
  const noMedia = await table(dir, { card: 'card.json' });
  expect(missing.error).toMatch(/trellis: .*out\/boss\.png does not exist/u);
  expect(noMedia.error).toContain('codex-code: no "card": true image or video output');
});

it('refuses a bake-off without bakeoff.json, with no arms, or with an arm filed under another name', async () => {
  const noSpec = tempDir('gm-bakeoff-');
  mkdirSync(join(noSpec, 'trellis'));
  expect((await table(noSpec)).error).toContain('bakeoff.json is missing');
  expect((await table(bakeoff([]))).error).toContain('has no arm folders');
  const renamed = bakeoff([trellis]);
  mkdirSync(join(renamed, 'other'));
  writeFileSync(join(renamed, 'other', 'arm.json'), JSON.stringify(codex));
  expect((await table(renamed)).error).toContain('other: arm is "codex-code"');
});
