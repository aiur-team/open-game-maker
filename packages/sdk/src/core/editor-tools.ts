import type { HostToGame, Patch } from '@ogm/contracts/bridge';
import type { EditorLine, GameManifest } from '@ogm/contracts/game';

import { declaresEditorAction, readEditor } from './editor-declarations.js';
import { createEditorMoments } from './editor-moment.js';
import { createEditorView } from './editor-view.js';
import type { SendEnvelope } from './host-api.js';
import { answerPicture } from './editor-picture.js';
import { neutralActions } from './neutral-actions.js';
import type { GameMode, RuntimeImpl } from './runtime.js';
import { createTestValues } from './test-values.js';

const TOOLS = [
  'editor.action',
  'editor.camera',
  'editor.test',
  'editor.time',
  'editor.mark',
  'editor.start',
  'editor.lines',
  'editor.line.show',
  'editor.picture',
] as const;
type ToolEnvelope = Extract<HostToGame, { t: (typeof TOOLS)[number] }>;
export const isTool = (envelope: HostToGame): envelope is ToolEnvelope =>
  (TOOLS as readonly string[]).includes(envelope.t);

/** The bridge takes 262,144 characters a message, and a list that is dropped would leave the editor waiting. */
const MAX_LINES_CHARS = 200_000;

function fitting(all: readonly EditorLine[] = []): { lines: EditorLine[] } {
  let size = 0;
  const fits = (line: EditorLine) => (size += JSON.stringify(line).length + 1) <= MAX_LINES_CHARS;
  return { lines: all.slice(0, 1_000).filter(fits) };
}

/** In play a shown line would talk over what is really said. */
const showLine = <D, S>({ mode, instance }: RuntimeImpl<D, S>, id: string) =>
  mode === 'edit' ? instance.showLine!(id) : { ok: false as const, reason: 'The game is running' };

/** What a person does to the running game while making it. None of it is part of the design. */
export function createEditorTools<D, S>(options: {
  manifest: GameManifest;
  /** The game's engine runs by itself, so the SDK's clock can't slow it. */
  ownLoop: boolean;
  getDesign: () => D;
  arenaActive: () => boolean;
  /** A fight in the arena is going on. */
  arenaPlays: () => boolean;
  inRoom: () => boolean;
  /** A native save is being made, of the run as it was. */
  saving: () => boolean;
  pictures: boolean;
  onRestored: () => void;
  send: SendEnvelope;
}) {
  const { manifest, ownLoop, send } = options;
  const tests = createTestValues(manifest);
  const moments = createEditorMoments<D, S>({
    ...options,
    blocked: () =>
      options.inRoom()
        ? 'Not in an online game'
        : options.arenaActive()
          ? 'The arena has its own reset'
          : options.saving()
            ? 'The game is saving'
            : undefined,
  });
  const inPlay = new Set(readEditor(manifest).play);
  const view = createEditorView<D, S>(options);
  const savesOff = () => tests.savesOff || moments.savesOff;

  function act({ instance, mode }: RuntimeImpl<D, S>, envelope: Extract<ToolEnvelope, { t: 'editor.action' }>): void {
    const { id } = envelope.payload;
    const isOpen = mode === 'edit' || (inPlay.has(id) && !options.inRoom());
    if (!isOpen || !declaresEditorAction(manifest, id) || !instance.editorAction)
      return void send('error', { code: 'unsupported', message: 'editor action is unavailable' }, envelope.id);
    try {
      instance.editorAction(id);
    } catch (error) {
      send('error', { code: 'editor_action_failed', message: String(error) }, envelope.id);
    }
  }

  return {
    tests,
    beginPlay: view.beginPlay,
    recordDesign: (patches: readonly Patch[]) => moments.recordDesign(patches),
    /** This run is not the player's own: a cheat was on, or it began at a chosen place or moment. */
    savesOff,
    /** Passes on what the game tells the host. An achievement of such a run is kept back: false. */
    fromGame: ((type, payload, ...rest) => {
      const isAward = type === 'event' && (payload as { kind?: string }).kind === 'achievement';
      return isAward && savesOff() ? false : send(type, payload, ...rest);
    }) as SendEnvelope,
    /** Play that begins is a moment to come back to. */
    setMode(active: RuntimeImpl<D, S>, mode: GameMode): void {
      const starts = active.mode === 'edit' && mode === 'play';
      if (starts) view.beginPlay(active);
      active.setMode(mode);
      if (!starts) return;
      moments.forget();
      moments.mark(active);
    },
    /** Online rules are the same for everyone. */
    enterRoom(active: RuntimeImpl<D, S>): void {
      view.goHome(active);
      if (active.clock.rate !== 1) setTime(options, active, 1);
      tests.end(active.instance);
    },
    handle(active: RuntimeImpl<D, S>, envelope: ToolEnvelope): void {
      const { instance } = active;
      const unsupported = (message: string) => void send('error', { code: 'unsupported', message }, envelope.id);
      switch (envelope.t) {
        case 'editor.action':
          return act(active, envelope);
        case 'editor.camera':
          return view.handle(active, envelope);
        case 'editor.test':
          if (options.inRoom() || options.saving() || !instance.setTest)
            return unsupported('test values are unavailable');
          return tests.set(instance, envelope.payload.values, options.arenaActive());
        case 'editor.time':
          if (options.inRoom() || (ownLoop && !instance.setTime)) return unsupported('time is unavailable');
          return setTime(options, active, envelope.payload.rate, envelope.payload.step);
        case 'editor.mark':
          return void send('editor.marked', moments.mark(active), envelope.id);
        case 'editor.start':
          return void send('editor.started', moments.start(active, envelope.payload.at), envelope.id);
        case 'editor.lines':
          return void send('editor.linesFound', fitting(instance.lines?.(envelope.payload.ids)), envelope.id);
        case 'editor.line.show':
          if (!instance.showLine) return unsupported('showing a line is unavailable');
          return void send('editor.line.shown', showLine(active, envelope.payload.id), envelope.id);
        case 'editor.picture':
          return answerPicture(active, envelope.id, options);
      }
    },
  };
}

function setTime<D, S>(
  { manifest, ownLoop }: { manifest: GameManifest; ownLoop: boolean },
  active: RuntimeImpl<D, S>,
  rate: number,
  step?: number,
): void {
  const stops = rate === 0 && active.clock.rate !== 0;
  if (stops) active.discardPendingInput();
  active.clock.setRate(rate);
  /* What is let go while it stands still is never heard. */
  if (stops) active.releaseLocalActions(neutralActions(manifest));
  if (ownLoop) active.instance.setTime?.(rate, step);
  else if (step) active.stepHeld(step);
}
