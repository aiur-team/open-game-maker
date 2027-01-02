import { useEffect, useLayoutEffect, useState } from 'react';

import { editorItems } from '@ogm/contracts/browser';

import { CatalogueSearch, GlassBoardButton, GlassEditorTrack } from '../../../components/glass';
import '../../../components/glass/glass-editor-find.css';
import { CardPicture } from '../cards/CardPicture';
import { useCanvasView } from '../canvas-view';
import { useSide } from '../map/use-pack';
import { itemAttachment } from '../place/cards';
import { useItemPictures } from '../place/approved-assets';
import { useSceneWork } from '../scenes/scene-work';
import { EditorIcon, SEVERAL, useEditorShell } from '../shell';
import { usePlacedThings } from '../tools/placed-things';
import { matching, placedKinds, type Kind } from './found';
import { useBringIntoView } from './use-bring-into-view';

/**
 * What is placed, by kind, with a search over it (issue 4469, prototypes/ui/editor-find). A press on one thing selects
 * it and brings it into view, and the next opens its values. A press on a kind selects all of it.
 */
export function FindThings() {
  const { openProperties } = useEditorShell();
  const things = usePlacedThings();
  const show = useBringIntoView();
  const [words, setWords] = useState('');
  const [opened, setOpened] = useState<Readonly<Record<string, boolean>>>({});
  const kinds = usePlacedKinds();
  const pictureOf = useKindPictures(kinds);
  const { selection } = things;
  useEffect(() => () => useCanvasView.setState({ listed: undefined }), []);

  const isPicked = (ids: readonly string[]) =>
    selection.length === ids.length && ids.every((id) => selection.includes(id));
  const pick = (ids: readonly string[], label: string) => {
    const [first] = ids;
    if (first === undefined) return;
    if (ids.length > 1) {
      things.select(ids);
      return openProperties({ id: SEVERAL, label: `${ids.length} things` });
    }
    if (isPicked(ids)) return openProperties({ id: first, label });
    useCanvasView.setState({ listed: first });
    things.select(ids);
    show(first);
  };
  const found = matching(kinds, words);
  return (
    <>
      <div className="toprow">
        <CatalogueSearch
          value={words}
          onChange={setWords}
          searchLabel="Find what is placed"
          placeholder="Find"
          clearLabel="Clear"
          dictates={false}
          className="gf search finding"
          buttonClassName="fb ic"
          icon={<EditorIcon name="search" size={18} />}
        />
      </div>
      {found.length ? (
        <div className="scr found">
          <div className="ab-albums">
            <section className="mgrp mcard ab-album" aria-label="Placed">
              {found.map((kind) => {
                const { label, isPart, things: own } = kind;
                const ids = own.map(({ id }) => id);
                const isSingle = ids.length === 1;
                const isOpen = isPart ? (opened[kind.kind] ?? true) : !isSingle && opened[kind.kind] === true;
                return [
                  <GlassEditorTrack
                    key={kind.kind}
                    art={<CardPicture className="ab-art" {...pictureOf(kind)} />}
                    name={label}
                    label={isSingle ? undefined : `Select all: ${label}, ${ids.length}`}
                    current={!isOpen && isPicked(ids)}
                    onOpen={() => pick(ids, label)}
                    action={
                      <>
                        <span className="cnt">{ids.length}</span>
                        {isSingle ? null : (
                          <GlassBoardButton
                            className="gb round"
                            aria-label={`${isOpen ? 'Close' : 'Show each'} ${label}`}
                            aria-expanded={isOpen}
                            onClick={() => setOpened({ ...opened, [kind.kind]: !isOpen })}
                          >
                            <EditorIcon name={isOpen ? 'up' : 'down'} size={18} />
                          </GlassBoardButton>
                        )}
                      </>
                    }
                  />,
                  ...(isOpen ? own : []).map(({ id, name, tags }) => (
                    <GlassEditorTrack
                      key={id}
                      inside
                      name={name}
                      current={isPicked([id])}
                      onOpen={() => pick([id], label)}
                    >
                      {tags.length ? (
                        <span className="ab-tsub">
                          <span>{tags.join(', ')}</span>
                        </span>
                      ) : null}
                    </GlassEditorTrack>
                  )),
                ];
              })}
            </section>
          </div>
        </div>
      ) : words ? (
        <div className="nothing">Nothing found</div>
      ) : null}
    </>
  );
}

/** What is placed, read again only when that changed, and after the open map has drawn it. */
function usePlacedKinds(): readonly Kind[] {
  const { categories, category, editor, gameId, scene = '' } = useEditorShell();
  const things = usePlacedThings();
  const [kinds, setKinds] = useState<readonly Kind[]>([]);
  const { arena, manifest, session } = editor;
  const drawn = useSceneWork(gameId, scene).drawing?.history.present;
  useLayoutEffect(() => {
    const cards = (category ? [category, ...categories] : categories).flatMap(editorItems);
    setKinds(
      placedKinds(
        things,
        manifest.editor?.tags ?? [],
        cards.map(({ id }) => id),
      ),
    );
  }, [arena?.active, arena?.layout, category, drawn, manifest, session.doc, things.map === undefined]);
  return kinds;
}

/** The picture of a kind's card, or the line art its chip has. */
function useKindPictures(kinds: readonly Kind[]) {
  const { category, gameId } = useEditorShell();
  const cardOf = ({ asset, chip, kind, label }: Kind) =>
    chip?.items?.find(({ id }) => id === kind) ?? { id: kind, label, asset };
  const side = useSide();
  const pictures = useItemPictures(gameId, kinds.map(cardOf));
  return (kind: Kind) => {
    const { image, imageMode } = itemAttachment('', '', cardOf(kind), pictures, side);
    return { image, imageMode, icon: kind.chip?.icon ?? category!.icon };
  };
}
