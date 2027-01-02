import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { COMMANDS_DIR, checkSkill, loadCommands } from '@ogm/gm-cli';
import { controlDeclSchema, type GameInstance, type GameModule } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

const SKILL = fileURLToPath(new URL('./SKILL.md', import.meta.url));
const OUTCOMES = fileURLToPath(new URL('./references/tune-by-outcome.md', import.meta.url));

const CATEGORIES = fileURLToPath(new URL('./references/editor-categories.md', import.meta.url));
const SKILLS = fileURLToPath(new URL('../', import.meta.url));

const sdkExports = {
  ControlDecl: controlDeclSchema.shape,
  GameModule: { controls: 1 } satisfies Pick<Record<keyof GameModule<unknown, unknown>, 1>, 'controls'>,
  GameInstance: {
    applyDesign: 1,
    editorAction: 1,
    editorArena: 1,
    screenToWorld: 1,
    worldToScreen: 1,
    liveEdit: 1,
    setView: 1,
  } satisfies Pick<
    Record<keyof GameInstance<unknown, unknown>, 1>,
    'applyDesign' | 'editorAction' | 'editorArena' | 'screenToWorld' | 'worldToScreen' | 'liveEdit' | 'setView'
  >,
};

describe('gm-tunables skill', () => {
  it('stays short and teaches the live editor contracts', async () => {
    const text = readFileSync(SKILL, 'utf8');
    const outcomes = readFileSync(OUTCOMES, 'utf8');
    const commands = new Set((await loadCommands(COMMANDS_DIR)).keys());
    const outcomeRows = outcomes.split('\n').filter((line) => /^\| `[^`]+` \|/.test(line));

    expect(text.trimEnd().split('\n').length).toBeLessThanOrEqual(80);
    expect(text).toContain('`src/tunables.ts`');
    expect(text).toContain('`GameModule.controls`');
    expect(text).toContain('`manifest.controls`');
    expect(text).toContain('`ControlDecl`');
    expect(text).toContain('`GameInstance.applyDesign`');
    expect(text).toContain('`GameInstance.liveEdit`');
    expect(text).toContain('`GameInstance.editorArena`');
    expect(text).toContain('`GameInstance.screenToWorld`');
    expect(text).toMatch(/description:.*arena placement and playtests/);
    expect(text).toContain('JSON-compatible');
    expect(text).toContain("`'live'`");
    expect(text).toContain("`'restart-scene'`");
    expect(text).toContain('Adapters consume those game-owned values');
    expect(text).toContain('Never ship lil-gui');
    expect(outcomeRows.length).toBeGreaterThanOrEqual(8);
    expect(outcomes).toContain('| `jump feels floaty` | Lower `apexSeconds`. |');
    expect(outcomes).not.toMatch(/\b\d+(?:\.\d+)?\b/);
    expect(checkSkill(SKILL, { commands, sdkExports })).toEqual({ commands: [], sdk: [] });
  }, 300_000);

  it('teaches categories, and no skill still teaches the old panels', () => {
    const text = readFileSync(CATEGORIES, 'utf8');
    expect(readFileSync(SKILL, 'utf8')).toContain('(references/editor-categories.md)');
    /* The kinds of chip a game can declare; `group` only holds others. */
    for (const kind of ['assets', 'scenes', 'test', 'controls', 'look']) expect(text).toContain(`| \`${kind}\``);
    const guides = readdirSync(SKILLS).flatMap((skill) =>
      ['', 'references'].flatMap((folder) => {
        const directory = join(SKILLS, skill, folder);
        return existsSync(directory) && statSync(directory).isDirectory()
          ? readdirSync(directory).flatMap((name) => (name.endsWith('.md') ? [join(directory, name)] : []))
          : [];
      }),
    );
    expect(guides.length).toBeGreaterThan(50);
    expect(guides.filter((path) => readFileSync(path, 'utf8').includes('editorPanels'))).toEqual([]);
  });
});
