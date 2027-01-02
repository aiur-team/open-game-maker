import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { SpokenText } from '@gm/sdk/audio';
import { COMMANDS_DIR, checkSkill, loadCommands } from '@ogm/gm-cli';
import {
  hudModelSchema,
  type GameInstance,
  type HostApi,
  type MultiplayerHooks,
  type PlayerSettings,
  type Viewport,
} from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

const SKILL = fileURLToPath(new URL('./SKILL.md', import.meta.url));

/* Type-only contracts are mirrored key by key; `satisfies` fails typecheck when a contract gains or loses a key. */
const sdkExports = {
  HudModel: hudModelSchema,
  SpokenText,
  Viewport: { w: 1, h: 1, dpr: 1, orientation: 1, safe: 1, controlsInset: 1, hud: 1 } satisfies Record<
    keyof Viewport,
    1
  >,
  PlayerSettings: {
    mute: 1,
    volume: 1,
    musicVolume: 1,
    haptics: 1,
    textScale: 1,
    reduceMotion: 1,
    reduceFlash: 1,
    shakeStrength: 1,
    effectIntensity: 1,
    gameOptions: 1,
    keyboardBindings: 1,
    touchSide: 1,
    onScreenControls: 1,
    controllerLayout: 1,
  } satisfies Record<keyof PlayerSettings, 1>,
  MultiplayerHooks: { spawn: 1, despawn: 1, snapshot: 1, applySnapshot: 1, hud: 1 } satisfies Record<
    keyof MultiplayerHooks,
    1
  >,
  HostApi: {
    capabilities: 1,
    worker: 1,
    input: 1,
    rng: 1,
    viewport: { current: 1, onChange: 1 } satisfies Record<keyof HostApi['viewport'], 1>,
    events: 1,
    settings: { onChange: 1 } satisfies Record<keyof HostApi['settings'], 1>,
    haptics: { pulse: 1 } satisfies Record<keyof HostApi['haptics'], 1>,
    external: { openURL: 1, textInput: 1 } satisfies Record<keyof NonNullable<HostApi['external']>, 1>,
    test: 1,
    setHostPauseVisible: 1,
    setInPlay: 1,
    requestPause: 1,
    back: { set: 1, on: 1 } satisfies Record<keyof NonNullable<HostApi['back']>, 1>,
    controls: { set: 1, glyph: 1 } satisfies Record<keyof NonNullable<HostApi['controls']>, 1>,
    textEntry: { open: 1 } satisfies Record<keyof NonNullable<HostApi['textEntry']>, 1>,
    editor: { setPanels: 1 } satisfies Record<keyof NonNullable<HostApi['editor']>, 1>,
    scenes: { list: 1, read: 1 } satisfies Record<keyof NonNullable<HostApi['scenes']>, 1>,
    runOptions: 1,
  } satisfies Record<keyof HostApi, unknown>,
  GameInstance: {
    pause: 1,
    resume: 1,
    dispose: 1,
    applyDesign: 1,
    liveEdit: 1,
    serialize: 1,
    serializeAsync: 1,
    onSaveWritten: 1,
    restore: 1,
    restoreAsync: 1,
    onStartupRestored: 1,
    migrate: 1,
    migrateAsync: 1,
    pick: 1,
    worldToScreen: 1,
    screenToWorld: 1,
    validatePlacement: 1,
    setSelection: 1,
    setCamera: 1,
    editorAction: 1,
    loadScene: 1,
    checkScene: 1,
    rollPool: 1,
    sceneTrail: 1,
    tryScene: 1,
    sceneHere: 1,
    editorArena: 1,
    net: 1,
    qa: 1,
    canSaveNow: 1,
    canRestoreNow: 1,
    drawHeld: 1,
    drawRings: 1,
    setTest: 1,
    setTime: 1,
    rewinds: 1,
    playFrom: 1,
    lines: 1,
    showLine: 1,
    setView: 1,
  } satisfies Record<keyof GameInstance<unknown, unknown>, 1>,
};

describe('gm-ui-hud skill', () => {
  it('stays short and keeps the platform HUD with the host', async () => {
    const text = readFileSync(SKILL, 'utf8');
    const commands = new Set((await loadCommands(COMMANDS_DIR)).keys());

    expect(text.trimEnd().split('\n').length).toBeLessThanOrEqual(120);
    expect(text).toContain('Never draw, restyle, cover, or duplicate it');
    expect(text).toContain('MultiplayerHooks.hud');
    expect(text).toContain('`safe` insets');
    expect(text).toContain('at most 25% of the screen');
    /* Keep the host controls clear on every game screen: play view has no host bar, only the Menu orb and Back (#688). */
    expect(text).toContain('Play view has no host bar');
    expect(text).toContain('Back and Menu occupy the top-left and top-right');
    expect(text).toContain('140 × 80 CSS px');
    /* Feedback never freezes play or floods the screen; the detail lives in one reference. */
    expect(text).toContain('Never freeze input or cut to a close-up');
    expect(text).toContain('references/feedback-hud.md');
    /* Kevin's standing UI preferences are cited, not restated elsewhere. */
    expect(text).toContain('preserve-functional-controls');
    expect(text).toContain('controller-layer');
    expect(text).toContain('context-accent-colour');
    /* The distortion, image-slot and controls gates are the automated checks for this skill's rules. */
    expect(text).toContain('`gm check images`');
    expect(text).toContain('`gm check controls`');
    expect(text).toContain('at least 16 CSS px');
    /* On-screen buttons must never hide what the player needs (#600); the zone covers the host overlay's footprint. */
    expect(text).toContain('must never cover important content');
    expect(text).toContain('140 × 200 CSS px');
    expect(text).toContain('qa/journeys/hud-clear.json');
    expect(text).toMatch(/title, play, paused, won, and lost/);
    expect(checkSkill(SKILL, { commands, sdkExports })).toEqual({ commands: [], sdk: [] });
  }, 300_000);

  it('links only reference files that exist', () => {
    const text = readFileSync(SKILL, 'utf8');
    const links = [...text.matchAll(/\]\((references\/[^)]+\.md)\)/g)].map((match) => match[1]!);

    expect(links.length).toBeGreaterThanOrEqual(4);
    for (const link of links) expect(existsSync(fileURLToPath(new URL(`./${link}`, import.meta.url))), link).toBe(true);
  });
});
