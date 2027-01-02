import { useMemo, useState } from 'react';

import { editorItems, type EditorCategory, type SceneDoc } from '@ogm/contracts/browser';

import { GlassBoardButton, GlassDevControl, GlassSlider } from '../../../components/glass';
import '../../../components/glass/glass-editor-strewing.css';
import { selectPieces, useOpenMap } from '../map/open-map';
import { canStrew, strew, strewnOf, type Strewn } from '../map/strew';
import { sceneWork, useSceneWork } from '../scenes/scene-work';
import { useDraft } from '../settings/use-draft';
import { EditorIcon, useEditorShell } from '../shell';
import { stepsOf, type Changed } from '../tools/scene-changes';
import type { AssetsChip } from './approved-assets';

const hold = (held?: Changed) => useOpenMap.setState({ held });
const newSeed = () => Math.floor(Math.random() * 0x7fffffff);

/** How much of a chip's own items is strewn over the open scene, where the game declares it (the boards "dress"). */
export function Strewing({ category, chip }: { category: EditorCategory; chip: AssetsChip }) {
  const { gameId, scene, playing, categories } = useEditorShell();
  const isOpen = useOpenMap((open) => open.map !== undefined);
  return chip.scatter && scene !== undefined && isOpen && !playing ? (
    <Amount key={`${gameId}/${scene}`} {...{ gameId, scene, category, categories, chip, scatter: chip.scatter }} />
  ) : null;
}

function Amount({
  gameId,
  scene,
  category,
  categories,
  chip,
  scatter: { label, on },
}: {
  gameId: string;
  scene: string;
  category: EditorCategory;
  categories: readonly EditorCategory[];
  chip: AssetsChip;
  scatter: NonNullable<AssetsChip['scatter']>;
}) {
  const { drawing, found } = useSceneWork(gameId, scene);
  const pack = useOpenMap((open) => open.map?.pack);
  const doc = drawing?.history.present;
  /** What was asked for last. Where nothing fits, no piece can tell. */
  const [asked, setAsked] = useState<Strewn & { doc?: SceneDoc }>(() => ({ amount: 0, seed: newSeed() }));
  const is = (doc && strewnOf(doc)) ?? { amount: asked.doc === doc ? asked.amount : 0, seed: asked.seed };

  const around = pack && {
    pack,
    sprites: drawing?.sprites ?? {},
    items: (chip.items ?? []).filter(({ id }) => !on.includes(id)),
    on: editorItems(category).filter(({ id }) => on.includes(id)),
    openings: found?.openings,
    walk: categories.flatMap(editorItems).filter(({ walk }) => walk),
  };
  const make = (now: SceneDoc, strewn: Strewn) => {
    const before = strewnOf(now);
    const isSame = before?.amount === strewn.amount && before.seed === strewn.seed;
    return isSame || !around || (!before && !strewn.amount) ? undefined : { doc: strew(now, around, strewn), refs: [] };
  };
  const steps = useMemo(() => stepsOf({ gameId, scene, select: selectPieces, hold }), [gameId, scene]);
  const save = (strewn: Strewn) => {
    hold();
    steps.change((now) => make(now, strewn), 'setting');
    setAsked({ ...strewn, doc: sceneWork(gameId, scene).drawing?.history.present });
  };
  /* The map shows each step of a drag like a piece in hand. The one it stops at is the change. */
  const { draft, move, row } = useDraft({
    isSaved: () => false,
    show(value) {
      const now = sceneWork(gameId, scene).drawing?.history.present;
      hold(now && make(now, { ...is, amount: Number(value) }));
    },
    save: (value) => save({ ...is, amount: Number(value) }),
  });
  if (!doc || !around || !canStrew(doc, around)) return null;

  const amount = draft ? Number(draft.value) : is.amount;
  return (
    <div className="set strewing">
      <div className="host" {...row}>
        <GlassDevControl label={label}>
          <GlassSlider
            aria-label={label}
            aria-valuetext={`${amount}%`}
            step={5}
            value={amount}
            displayValue={`${amount}%`}
            onChange={(event) => move(event.currentTarget.valueAsNumber)}
          />
          <GlassBoardButton
            className="again"
            aria-label="Reshuffle"
            disabled={!amount}
            onClick={() => save({ amount, seed: newSeed() })}
          >
            <EditorIcon name="shuffle" size={20} />
          </GlassBoardButton>
        </GlassDevControl>
      </div>
    </div>
  );
}
