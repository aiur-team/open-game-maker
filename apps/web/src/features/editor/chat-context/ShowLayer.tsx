import { useEffect, useRef } from 'react';

import { controlPanel, type EditorCategory, type OfferedShow } from '@ogm/contracts/browser';

import { findSetting } from '../chat-change/decide';
import { useThingBox } from '../canvas-view';
import { usePanelNavigation } from '../panel-navigation';
import { useGoTo } from '../scenes/go-to';
import { hasInput } from '../settings/control-inputs';
import { useEditorShell } from '../shell';
import { usePlacedThings, type CanvasThings } from '../tools/placed-things';
import { hail, offerShower, useHailed, type Shower } from './show-request';
import '../settings/hailed.css';

/** The category and the chips at `category/chip`, with the group a chip is in. Without a chip it is the gear. */
function placeOf(categories: readonly EditorCategory[], panel: string) {
  const [id, chip] = panel.split('/');
  const category = categories.find((each) => each.id === id);
  if (!category) return undefined;
  if (chip === undefined) return { category, chips: [] };
  for (const entry of category.subcategories) {
    if (entry.id === chip) return { category, chips: [chip] };
    if (entry.kind === 'group' && entry.subcategories.some((child) => child.id === chip))
      return { category, chips: [entry.id, chip] };
  }
  return undefined;
}

/** Opens what a button under a reply means, and marks it for a moment (prototypes/ui/editor-chat-shows, #4461). */
export function ShowLayer() {
  const shell = useEditorShell();
  const { categories, controls, editor, playing, scene } = shell;
  const { closeChat } = usePanelNavigation();
  const goTo = useGoTo();
  const things = usePlacedThings();
  const canvas = things.map ? 'scene' : editor.arena?.active ? 'arena' : 'level';

  const panelOf = (shown: OfferedShow) => {
    if ('panel' in shown) return shown.panel;
    const control = 'control' in shown ? findSetting(controls, shown.control)?.control : undefined;
    return control && hasInput(control) ? controlPanel(categories, control.id) : undefined;
  };
  const shower: Shower = {
    has(shown) {
      if (!('ids' in shown)) {
        const panel = panelOf(shown);
        return panel !== undefined && placeOf(categories, panel) !== undefined;
      }
      /* What lies on a canvas that is not open is not known here. The press opens it. */
      if (shown.canvas !== canvas || shown.scene !== (canvas === 'scene' ? scene : undefined))
        return categories.some((category) => category.canvas === shown.canvas);
      return shown.ids.some((id) => things.thing(id));
    },
    show(shown) {
      if (playing) shell.edit();
      closeChat();
      if ('ids' in shown) {
        const there = categories.find((category) => category.canvas === shown.canvas);
        if (there && shell.category?.canvas !== shown.canvas) shell.open(there.id);
        if (shown.scene !== undefined && shown.scene !== scene) goTo({ scene: shown.scene });
        return hail({ ids: shown.ids });
      }
      const place = placeOf(categories, panelOf(shown) ?? '');
      if (!place) return;
      shell.open(place.category.id, ...place.chips);
      if (!place.chips.length) shell.openSettings('category');
      shell.unfold();
      if ('control' in shown) hail({ control: findSetting(controls, shown.control)!.control.id });
    },
  };
  const live = useRef(shower);
  live.current = shower;
  /* The buttons look again when something they can mean comes or goes. */
  const known = JSON.stringify([canvas, scene, things.ids, controls.length, categories.map(({ id }) => id)]);
  const { chatKey } = editor;
  useEffect(() => {
    if (chatKey === undefined) return;
    return offerShower(chatKey, { has: (shown) => live.current.has(shown), show: (shown) => live.current.show(shown) });
  }, [chatKey, known]);

  const hailed = useHailed((state) => state.ids);
  if (!hailed || playing) return null;
  return (
    <div className="ogm-board cat ev-canvas">
      {hailed.map((id) => (
        <Ring key={id} id={id} things={things} />
      ))}
    </div>
  );
}

function Ring({ id, things }: { id: string; things: CanvasThings }) {
  const followed = useThingBox(things.map ? undefined : id);
  const box = things.map ? things.map.box(id) : followed;
  return box ? (
    <div className="ent" style={box}>
      <div className="selring" data-hailed />
    </div>
  ) : null;
}
