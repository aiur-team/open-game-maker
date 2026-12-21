import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { gm, tempDir } from './helpers.js';

const core = readFileSync(fileURLToPath(new URL('../../../skills/gm-core/SKILL.md', import.meta.url)), 'utf8');
const guardrails = readFileSync(
  fileURLToPath(new URL('../../../skills/gm-core/references/guardrails.md', import.meta.url)),
  'utf8',
);
const planning = readFileSync(
  fileURLToPath(new URL('../../../skills/gm-new-game/references/planning.md', import.meta.url)),
  'utf8',
);
const rows: Record<string, Record<string, RegExp[]>> = {
  healthy: {
    save: [/lower effort/i, /cheaper model/i, /paid generation.*ask/i],
    balanced: [/default effort/i, /default model/i, /paid generation.*within.*cap/i],
    best: [/strongest model/i, /high effort/i],
  },
  limited: {
    save: [/defer optional work/i, /paid generation.*executor/i, /scope cuts.*gm decide/i],
    balanced: [/lower effort one step/i, /paid generation.*ask/i, /scope cuts.*gm decide/i],
    best: [/keep model/i, /paid generation.*ask/i],
  },
  critical: Object.fromEntries(['save', 'balanced', 'best'].map((preference) => [preference, [/wait.*reset/i]])),
  unknown: Object.fromEntries(
    ['save', 'balanced', 'best'].map((preference) => [preference, [/balanced.*model/i, /known cap/i]]),
  ),
};

function cell(document: string, level: string, preference: string): string {
  const row = document.split('\n').find((line) => line.toLowerCase().startsWith(`| ${level} |`));
  const column = ['save', 'balanced', 'best'].indexOf(preference) + 2;
  return row?.split('|')[column]?.trim() ?? '';
}

function fixture(level: string, preference: string): string {
  const cwd = tempDir('gm-energy-policy-');
  execFileSync('git', ['init', '-q'], { cwd });
  mkdirSync(join(cwd, '.gm/context'), { recursive: true });
  writeFileSync(
    join(cwd, '.gm/context/bundle.json'),
    JSON.stringify({
      v: 1,
      jobId: 'j1',
      gameId: 'g1',
      repo: 'everdred-games/gm-g1',
      kind: 'feature',
      skillPackVersion: '1.0.0',
      skillPackUrl: 'http://127.0.0.1:4000/internal/skills/1.0.0.tgz',
      gameContext: {
        title: 'Castle Run',
        family: 'chunky-low-poly',
        pov: 'iso',
        genre: 'platformer',
        multiplayer: false,
        paidApisDuringGameplay: false,
        branch: 'main',
        lockfilePath: 'assets.lock.json',
      },
      energy: { level, preference, windows: [], services: [], sources: [] },
    }),
  );
  return cwd;
}

describe('Energy conservation guidance', () => {
  for (const [level, preferences] of Object.entries(rows)) {
    for (const [preference, rules] of Object.entries(preferences)) {
      it(`${level} / ${preference} selects the same rule for agents and planners`, async () => {
        const result = await gm(['energy', '--json'], { cwd: fixture(level, preference) });
        expect(result.code).toBe(0);
        const energy = JSON.parse(result.out[0]!);
        const agentRule = cell(core, energy.level, energy.preference);
        expect(cell(planning, energy.level, energy.preference)).toBe(agentRule);
        for (const rule of rules) expect(agentRule).toMatch(rule);
      });
    }
  }

  it('retains the common paid-generation and quality safeguards', () => {
    const energy = /## Energy[^\n]*\n[\s\S]*?(?=\n## |$)/i;
    const coreEnergy = core.match(energy)?.[0] ?? '';
    const paidMedia = guardrails.match(/\n## Paid media\n[\s\S]*?(?=\n## |$)/)?.[0] ?? '';
    expect(coreEnergy).toMatch(/\]\(references\/guardrails\.md#paid-media\)/);
    expect(paidMedia).toContain('## Paid media');
    for (const section of [`${coreEnergy}\n${paidMedia}`, planning.match(energy)?.[0] ?? '']) {
      const guidance = section.replace(/\s+/g, ' ');
      expect(guidance).toMatch(/save.*paid generation.*ask/i);
      expect(guidance).toMatch(/scope cuts?.*gm decide/i);
      expect(guidance).toMatch(/never (?:silently cut scope|cut scope silently)/i);
      expect(guidance).toMatch(/never lower (?:a )?quality gate/i);
      expect(guidance).toMatch(/Executor.*fresh Energy reading/i);
      expect(guidance).toContain('/internal/jobs/by-ticket/<ticket>/bundle?fresh=1');
      expect(guidance).toContain('gm energy --json --bundle');
      expect(guidance).toContain('X-OGM-Preview-Token');
      expect(guidance).toContain('X-OGM-Workspace');
      expect(guidance).toMatch(/missing preference.*ask.*approval/i);
      expect(guidance).toMatch(/serialize.*fal.*ledger/i);
      expect(guidance).toMatch(/API.*fal.*same.*ledger/i);
      expect(guidance).toMatch(/lock.*entire fal3d run/i);
      expect(guidance).toMatch(/hold marker.*reconcil/i);
      expect(guidance).toMatch(/capacity.*unavailable.*wait/i);
      expect(guidance).toMatch(/wait for explicit approval before the paid call/i);
      expect(guidance).toMatch(/`gm decide`.*player-facing scope/i);
      expect(guidance).toMatch(/never ask the creator.*providers.*budgets/i);
      expect(guidance).toMatch(/at critical.*wait for the reset before .*paid generation/i);
    }
  });
});
