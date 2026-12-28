import type { ComponentType } from 'react';

import type { EditorCategory, EditorSubcategory } from '@ogm/contracts/browser';

import { showsTests } from '../test-values';
import { useEditorShell, type EditorCrumb, type EditorShell } from './context';
import { GridSettings } from './GridSettings';
import { panelSlot, type EditorPanelProps, type EditorSlots } from './slots';
import { standIns } from './stand-ins';

/** What the open chip shows, or the gear: the open scene's settings, else the category's. */
export function PanelContent({ slots, category }: { slots: Partial<EditorSlots>; category: EditorCategory }) {
  const { subcategory, settings, scene, controls, snap, setSnap, editor } = useEditorShell();
  if (settings === 'scene' && scene && slots.sceneSettings)
    return <slots.sceneSettings category={category} scene={scene} />;
  if (settings) {
    const Settings = slots.settings ?? standIns.settings;
    return (
      <>
        {category.settings || showsTests(category, editor.arena?.tests) ? <Settings category={category} /> : null}
        {category.canvas ? <GridSettings snap={snap} setSnap={setSnap} /> : null}
      </>
    );
  }
  if (!subcategory) return null;
  const name = panelSlot(subcategory, controls);
  const Panel = (slots[name] ?? standIns[name]) as ComponentType<EditorPanelProps<EditorSubcategory['kind']>>;
  return <Panel key={subcategory.id} category={category} subcategory={subcategory} />;
}

/** The breadcrumbs after the category, unless the slot has its own. */
export function defaultTrail(
  { size, category, subcategory, settings, thing, open }: EditorShell,
  group?: { id: string; label: string },
): EditorCrumb[] {
  if (thing && size !== 'desktop') return [{ label: thing.label }];
  if (settings) return [{ label: 'Settings' }];
  if (!category || !subcategory) return [];
  const chip = { label: subcategory.label };
  return group ? [{ label: group.label, open: () => open(category.id, group.id) }, chip] : [chip];
}
