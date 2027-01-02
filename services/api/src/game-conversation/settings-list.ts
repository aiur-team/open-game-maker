import {
  ChatChange,
  controlDeclSchema,
  controlPanel,
  editorControlSets,
  chatSettingsOf,
  chatValue,
  nextChatValue,
  OWN_COLOUR,
  type ChatSettingDecl,
  type EditorContext,
  type GameManifest,
  type OfferedStep,
  type Settable,
} from '@ogm/contracts';
import { z } from 'zod';

import type { AppDeps } from '../app/types.js';
import { getDesignRuntime } from '../design/routes.js';
import { snapshotAt } from '../design/snapshot.js';
import { resolveBranch } from '../design/store.js';
import { dataLine } from './data-line.js';
import { chatPanels, type ChatPanel } from './panels.js';

/** A setting the chat may change, with its value when the message was sent. */
export type ChatSetting = {
  setting: ChatSettingDecl;
  now: Settable;
  /** Where the editor has it. */
  panel?: string;
};

const MAX_SETTINGS = 60;
const isSettable = (value: unknown): value is Settable => ['number', 'boolean', 'string'].includes(typeof value);

/** The settings on the open panel. */
function openControls(manifest: GameManifest, panel: string | undefined): ReadonlySet<string> {
  const [category, chip] = panel?.split('/') ?? [];
  const open = manifest.editorCategories?.find(({ id }) => id === category);
  if (!open) return new Set();
  const sets = editorControlSets(open);
  const shown = sets.filter((set) => 'id' in set && set.id === chip);
  return new Set((shown.length ? shown : sets).flatMap(({ controls }) => controls));
}

/**
 * What the main version declares and had at the design the message was sent from, the open panel's settings first. None
 * when the editor runs another build than that design has: its settings may be others.
 */
export async function chatSettings(
  deps: AppDeps,
  gameId: string,
  context: EditorContext,
): Promise<{ settings: ChatSetting[]; panels: ChatPanel[] }> {
  const { source } = getDesignRuntime(deps);
  const { buildId, doc } = await snapshotAt(
    deps.sqlite,
    source,
    resolveBranch(deps.sqlite, gameId, 'main').id,
    context.rev,
  );
  if (!buildId || buildId !== context.build) return { settings: [], panels: [] };
  const manifest = await source.manifest(gameId, buildId);
  const controls = z.array(controlDeclSchema).parse(manifest.controls ?? []);
  const open = openControls(manifest, context.panel);
  // The open panel's first. A long list of kinds of figures comes last, or it would push the others out.
  const place = ({ control, look }: ChatSettingDecl) => (look && 'kind' in look.who ? 2 : open.has(control.id) ? 0 : 1);
  const { editorCategories: categories = [] } = manifest;
  const settings = chatSettingsOf(controls)
    .sort((left, right) => place(left) - place(right))
    .flatMap((setting) => {
      const now = chatValue(setting, doc.globals);
      return isSettable(now)
        ? [{ setting, now, panel: setting.look ? undefined : controlPanel(categories, setting.control.id) }]
        : [];
    })
    .slice(0, MAX_SETTINGS);
  return { settings, panels: chatPanels(categories) };
}

/** Labels and values are the game's own words: none of them can close the markers, or start a line. */
export function settingsLines(settings: readonly ChatSetting[]): string[] {
  const cut = (text: string) => text.slice(0, 60);
  const range = ({ widget, look }: ChatSettingDecl) => {
    if (widget.kind === 'choice')
      return { options: widget.options.slice(0, 40).map(({ value, label }) => [value, cut(label)]) };
    if (look) return { colours: `#rrggbb, or "${OWN_COLOUR}" for the colour the game gave it` };
    if (widget.kind === 'color') return { colours: widget.palette?.slice(0, 40) ?? '#rrggbb' };
    if (widget.kind === 'slider') return { min: widget.min, max: widget.max, step: widget.step, unit: widget.unit };
    if (widget.kind === 'count') return { min: widget.min, max: widget.max };
    return {};
  };
  return settings.map(({ setting, now, panel }) =>
    dataLine({ control: setting.id, label: cut(setting.label), now, ...range(setting), panel }),
  );
}

/** The model fills in what it leaves out, now and then: `"times": null`, `"add": false`. */
export const withoutBlanks = (step: unknown): unknown =>
  typeof step === 'object' && step !== null
    ? Object.fromEntries(
        Object.entries(step).filter(
          ([key, value]) => value !== null && !(value === false && key !== 'to' && key !== 'suggest'),
        ),
      )
    : step;

/**
 * The steps of the model's answer, when each of them is one the listed settings can take. Otherwise none, also where only
 * one of them is wrong: half of a wish would look like all of it.
 */
export function fitChange(settings: readonly ChatSetting[], wanted: unknown): OfferedStep[] {
  const { data = [] } = ChatChange.safeParse(Array.isArray(wanted) ? wanted.map(withoutBlanks) : wanted);
  const steps = data.flatMap((step) => {
    const found = settings.find(({ setting }) => setting.id === step.control);
    if (!found || nextChatValue(found.setting, found.now, step) === undefined) return [];
    return [{ ...step, label: found.setting.label, from: found.now }];
  });
  return steps.length === data.length ? steps : [];
}
