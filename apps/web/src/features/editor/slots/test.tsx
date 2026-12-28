import type { KeyboardEvent } from 'react';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';

import { GlassButton } from '../../../components/glass';
import { ItemCard } from '../cards/ItemCard';
import { EditorFields, fieldDefaults } from '../fields/EditorFields';
import { useItemPictures } from '../place/approved-assets';
import { itemAttachment } from '../place/cards';
import { useEditorShell, type EditorPanelProps } from '../shell';

/** A chip's picked card, and by card the stats the creator changed. */
type Setup = { picked?: string; changed?: Readonly<Record<string, Readonly<Record<string, unknown>>>> };
type Setups = Record<string, Setup | undefined>;

/* The panel is gone while the game runs, so the pick and its stats last as long as the editor session. */
const kept = new WeakMap<object, StoreApi<Setups>>();
function setupsOf(session: object): StoreApi<Setups> {
  const setups = kept.get(session) ?? createStore<Setups>()(() => ({}));
  kept.set(session, setups);
  return setups;
}

/** Left and Right go across the two buttons. The app's focus search would take the slider above, which is nearer. */
function goAcross(event: KeyboardEvent<HTMLElement>) {
  const { firstElementChild: left, lastElementChild: right } = event.currentTarget;
  const next = event.key === 'ArrowLeft' ? left : event.key === 'ArrowRight' ? right : undefined;
  if (!(next instanceof HTMLElement) || next === event.target) return;
  event.preventDefault();
  event.stopPropagation();
  next.focus();
}

/**
 * The arena of a game without placement (V2LokiArena.dc.html and its Landscape and Desktop): one card is picked, Test
 * plays it with its stats and Reset puts the stats back. It draws only what the chip declares; what the stats do is the
 * game's.
 */
export default function TestPanel({ category, subcategory }: EditorPanelProps<'test'>) {
  const { gameId, size, editor, sessionStore } = useEditorShell();
  const { arena, session } = editor;
  const { items, fields = [] } = subcategory;
  const pictures = useItemPictures(gameId, items);
  const setups = setupsOf(sessionStore);
  const chip = `${category.id}/${subcategory.id}`;
  const setup = useStore(setups, (all) => all[chip]);
  const item = items.find(({ id }) => id === setup?.picked) ?? items[0]!;
  const defaults = fieldDefaults(fields, item.data);
  const changed = setup?.changed?.[item.id];
  const values = { ...defaults, ...changed };
  const keep = (next: Setup) => setups.setState({ [chip]: { ...setup, ...next } });
  const setStats = (stats: Readonly<Record<string, unknown>>) =>
    keep({ picked: item.id, changed: { ...setup?.changed, [item.id]: stats } });
  return (
    <>
      <div className={size === 'desktop' ? 'tiles grid3' : 'tiles tray'}>
        {items.map((entry) => (
          <ItemCard
            key={entry.id}
            item={itemAttachment(category.id, subcategory.id, entry, pictures)}
            icon={subcategory.icon ?? category.icon}
            aria-pressed={entry === item}
            disabled={session.readOnly}
            onClick={() => keep({ picked: entry.id })}
          />
        ))}
      </div>
      <div className="set">
        <EditorFields
          fields={fields}
          values={values}
          /* A pick taken away is the card's own again. */
          onChange={(id, value) => setStats({ ...changed, [id]: value ?? defaults[id] })}
          disabled={session.readOnly}
        />
        {arena?.error ? <p role="alert">{arena.error}</p> : null}
        <div className="two" onKeyDown={goAcross}>
          {fields.length || arena?.active ? (
            <GlassButton
              material="canvas"
              tone="ghost"
              size="sm"
              disabled={session.readOnly}
              onClick={() => {
                setStats({});
                if (arena?.active) arena.reset();
              }}
            >
              Reset
            </GlassButton>
          ) : null}
          <GlassButton
            material="canvas"
            tone="go"
            size="sm"
            /* After a reset from the pad the game still has the focus, and a controller could not leave it. */
            autoFocus={arena?.active && document.activeElement instanceof HTMLIFrameElement}
            disabled={
              session.readOnly ||
              !arena?.available ||
              arena.pending > 0 ||
              arena.recoveryRequired ||
              /* This build cannot play it. */
              editor.frame?.supports?.('arena') === false
            }
            onClick={() =>
              arena?.test([{ id: item.id, enemy: item.id, position: [0, 0, 0], data: { ...item.data, ...values } }])
            }
          >
            Test
          </GlassButton>
        </div>
      </div>
    </>
  );
}
