import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { COMMANDS_DIR, checkSkill, loadCommands } from '@ogm/gm-cli';
import type { ActionFrame, GmTestHooks, HostApi, PlayerSettings } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

const ROOT = dirname(fileURLToPath(import.meta.url));
const SKILL = join(ROOT, 'SKILL.md');
const SKILLS = resolve(ROOT, '..');

/* Every capitalised API the skill names must exist in the contracts, so a rename fails here, not in a worker. */
const sdkExports = {
  ActionFrame: {} as Record<keyof ActionFrame, 1>,
  FixedClock: 1,
  GmTestHooks: { probes: 1, advanceTime: 1 } satisfies Pick<Record<keyof GmTestHooks, 1>, 'probes' | 'advanceTime'>,
  HostApi: { haptics: 1, settings: 1 } satisfies Pick<Record<keyof HostApi, 1>, 'haptics' | 'settings'>,
  PlayerSettings: { reduceMotion: 1 } satisfies Pick<Record<keyof PlayerSettings, 1>, 'reduceMotion'>,
};

function linkedFiles(markdown: string, from: string): string[] {
  return [...markdown.matchAll(/\]\(([^)#]+\.md)\)/g)].map((match) => resolve(from, match[1]!));
}

describe('gm-game-feel skill', () => {
  it('stays short, names only real gm commands and contracts, and links only files that exist', async () => {
    const text = readFileSync(SKILL, 'utf8');
    const commands = new Set((await loadCommands(COMMANDS_DIR)).keys());
    expect(text.trimEnd().split('\n').length).toBeLessThanOrEqual(150);
    expect(text).toMatch(/^---\nname: gm-game-feel\ndescription: Load when /);
    expect(checkSkill(SKILL, { commands, sdkExports })).toEqual({ commands: [], sdk: [] });
    for (const file of linkedFiles(text, ROOT)) expect(existsSync(file), file).toBe(true);
  }, 300_000);

  it('keeps one rule in one place: combat rules live in gm-combat, movement cards live here', () => {
    const text = readFileSync(SKILL, 'utf8');
    expect(text).toContain('`gm-combat`');
    for (const card of ['jump-buffer-coyote', 'run-accel-turn', 'deadzone-camera', 'one-way-platforms'])
      expect(existsSync(join(ROOT, `references/cards/${card}.md`)), card).toBe(true);
  });

  it('cites the standing creator preferences it relies on by their registry ids', () => {
    const text = readFileSync(SKILL, 'utf8');
    const ids = readdirSync(resolve(SKILLS, '../preferences')).filter((name) => name.endsWith('.json'));
    for (const id of ['controller-layer', 'preserve-functional-controls']) {
      expect(ids).toContain(`${id}.json`);
      expect(text).toContain(`\`${id}\``);
    }
  });

  it('names camera and motion techniques with numbers, and credits a source it may only link to', () => {
    const page = readFileSync(join(ROOT, 'references/camera-and-motion.md'), 'utf8');
    for (const heading of ['Say it with the right name', 'Camera', 'Motion', 'The usual mistakes', 'Prove it'])
      expect(page).toContain(`## ${heading}`);
    expect(page).toContain('https://gamedev-cheatsheet.com/');
    for (const file of linkedFiles(page, join(ROOT, 'references'))) expect(existsSync(file), file).toBe(true);
  });

  it('states feel in frames so a worker can measure it', () => {
    const tiers = readFileSync(join(ROOT, 'references/feedback-tiers.md'), 'utf8');
    expect(tiers).toMatch(/\| Hit-stop \(both fighters\) \| 2-3 f \|/);
    expect(readFileSync(SKILL, 'utf8')).toContain('--record-fps 60');
  });

  it('flashes with calls Phaser 4 still has: setTintFill only logs an error', () => {
    const tiers = readFileSync(join(ROOT, 'references/feedback-tiers.md'), 'utf8');
    expect(tiers).not.toContain('(`setTintFill`)');
    expect(tiers).toContain('setTintMode(Phaser.TintModes.FILL)');
  });

  it('gives the movement cards ranges that reach every value in controls-feel', () => {
    const controls = readFileSync(join(ROOT, 'references/controls-feel.md'), 'utf8');
    const card = (name: string) => readFileSync(join(ROOT, `references/cards/${name}.md`), 'utf8');
    const range = (text: string, knob: string) =>
      text
        .match(new RegExp(`name: ${knob}, range: \\[([\\d.]+), ([\\d.]+)\\]`))!
        .slice(1)
        .map(Number);
    const air = controls.match(/\| Air control \| [\d.]+-([\d.]+) \| .* \| ([\d.]+)-[\d.]+ \|/)!;
    expect(range(card('run-accel-turn'), 'airControl')).toEqual([Number(air[2]), Number(air[1])]);
    for (const [row, knob] of [
      ['Coyote time', 'coyoteMs'],
      ['Jump buffer', 'jumpBufferMs'],
    ] as const) {
      const window = controls.match(new RegExp(`\\| ${row} \\| [^|(]*\\((\\d+)-(\\d+) ms\\)`))!;
      expect(range(card('jump-buffer-coyote'), knob), row).toEqual(window.slice(1).map(Number));
    }
  });

  it('gives the camera card the box and the smoothing of camera-and-motion', () => {
    const page = readFileSync(join(ROOT, 'references/camera-and-motion.md'), 'utf8');
    const card = readFileSync(join(ROOT, 'references/cards/deadzone-camera.md'), 'utf8');
    const range = (knob: string) =>
      card
        .match(new RegExp(`name: ${knob}, range: \\[([\\d.]+), ([\\d.]+)\\]`))!
        .slice(1)
        .map(Number);
    const box = page.match(/\*\*Deadzone:\*\* (\d+)-(\d+) % of the screen wide; in a side view (\d+)-(\d+) % high/)!;
    const [wideFrom, wideTo, highFrom, highTo] = box.slice(1).map((share) => Number(share) / 100);
    expect(range('deadzoneWidth')).toEqual([wideFrom, wideTo]);
    expect(range('deadzoneHeight')).toEqual([highFrom, highTo]);
    const [short, long] = page
      .match(/half the distance every (\d+)-(\d+) f/)!
      .slice(1)
      .map(Number);
    const perTick = (frames: number) => Number((1 - 0.5 ** (1 / frames)).toFixed(2));
    expect(range('followLerp')).toEqual([perTick(long!), perTick(short!)]);
  });
});
