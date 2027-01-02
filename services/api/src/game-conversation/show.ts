import {
  ChatShow,
  MAX_SHOWN,
  nextChatValue,
  type EditorContext,
  type OfferedShow,
  type Settable,
} from '@ogm/contracts';

import type { ChatPanel } from './panels.js';
import { withoutBlanks, type ChatSetting } from './settings-list.js';

/** What a question can be answered with: the listed settings, the panels and the things that carry a number. */
export type Showable = { settings: readonly ChatSetting[]; panels: readonly ChatPanel[]; context: EditorContext };

/** The value the setting would have. Nothing for one outside its range, or where it is that already. */
function suggested({ setting, now }: ChatSetting, suggest: Settable): Settable | undefined {
  const { widget } = setting;
  const isScale = widget.kind === 'slider' || widget.kind === 'count';
  if (isScale && (typeof suggest !== 'number' || suggest < widget.min || suggest > widget.max)) return undefined;
  return nextChatValue(setting, now, { control: setting.id, to: suggest });
}

function offer({ settings, panels, context }: Showable, wanted: ChatShow): OfferedShow | undefined {
  if ('panel' in wanted) return panels.find(({ panel }) => panel === wanted.panel);
  if ('control' in wanted) {
    const found = settings.find(({ setting }) => setting.id === wanted.control);
    if (!found?.panel) return undefined;
    const { id, label } = found.setting;
    /* `false` is a value for a switch only. Elsewhere the model filled in what it leaves out. */
    const isBlank = wanted.suggest === false && found.setting.widget.kind !== 'toggle';
    if (wanted.suggest === undefined || isBlank) return { control: id, label };
    const suggest = suggested(found, wanted.suggest);
    if (suggest === undefined) return undefined;
    return { control: id, label, ...(suggest !== found.now && { suggest }) };
  }
  const { names = {}, pointed, selected, scene } = context;
  const things = wanted.marks.map((mark) => (pointed ?? selected ?? []).find((each) => each.mark === mark));
  const placed = things.flatMap((thing) => (thing && 'id' in thing && thing.id ? [{ ...thing, id: thing.id }] : []));
  const [first] = placed;
  if (!first || placed.length < things.length) return undefined;
  const name = names[first.id] ?? names[first.kind] ?? first.kind;
  return {
    label: placed.length === 1 ? name : `${placed.length} things`,
    ids: placed.map(({ id }) => id),
    canvas: first.canvas,
    ...(first.canvas === 'scene' && scene !== undefined && { scene }),
  };
}

/** The buttons under the reply, at most three. One that means nothing in this game is left out; the reply stays. */
export function fitShow(showable: Showable, wanted: unknown): OfferedShow[] | undefined {
  const offered = (Array.isArray(wanted) ? wanted : []).flatMap((each) => {
    const parsed = ChatShow.safeParse(withoutBlanks(each));
    return (parsed.success && offer(showable, parsed.data)) || [];
  });
  const meant = (each: OfferedShow) => JSON.stringify({ ...each, suggest: undefined });
  /* Of two that mean the same, the one with a value stays, in the first one's place. */
  const shown = [...new Map(offered.map((each) => [meant(each), each]))].map(
    ([key, last]) => offered.find((each) => 'suggest' in each && meant(each) === key) ?? last,
  );
  return shown.length ? shown.slice(0, MAX_SHOWN) : undefined;
}
