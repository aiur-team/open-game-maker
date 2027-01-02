import { useEffect, type PointerEvent } from 'react';
import { flushSync } from 'react-dom';

import { editorSubcategories, type EditorCategory } from '@ogm/contracts/browser';

import { GlassOrb, type AssetBrowserItem } from '../../../components/glass';
import { Icon } from '../../../components/Icon';
import { EditorAssetBrowser } from '../EditorAssetBrowser';
import { useEditorShell } from '../shell';
import type { AssetsChip } from './approved-assets';
import { useCataloguePacks } from './approved-assets';
import { useAttach } from './attach';
import { useCatalogueOpen } from './catalogue-open';
import type { PlaceCard } from './cards';
import { usePlaceTarget } from './target';
import { useCardDrag } from './use-card-drag';

const hasCatalogue = (chip: { kind: string } | undefined): chip is AssetsChip =>
  chip?.kind === 'assets' && (chip as AssetsChip).catalogue !== undefined;

/** The open chip, or the category's first that takes pieces of the catalogue. */
const chipFor = (category: EditorCategory | undefined, open: { kind: string } | undefined) =>
  hasCatalogue(open) ? open : category && editorSubcategories(category).find((chip) => hasCatalogue(chip));

/**
 * The catalogue beside the running game: in the right panel's place, or on a sheet on an upright phone. The tools stay in
 * reach. A piece is dragged from it into the room, or attached to the chat, which closes it and folds the cards.
 */
export function Catalogue() {
  const { category, subcategory, playing, editor } = useEditorShell();
  const { open } = useCatalogueOpen();
  const chip = chipFor(category, subcategory) as AssetsChip | undefined;
  const ready = category?.canvas !== undefined && chip !== undefined && !playing;
  useEffect(() => {
    useCatalogueOpen.setState(ready ? { ready } : { ready, open: false });
    return () => useCatalogueOpen.setState({ ready: false, open: false });
  }, [ready]);
  return open && chip && category && !editor.suspendEditorPortals ? <Panel category={category} chip={chip} /> : null;
}

/** An upright phone folds the tools meanwhile, and the button that opened it with them. Another one takes its place. */
function useFocusAfterwards() {
  useEffect(
    () => () => {
      if (document.activeElement === document.body)
        document.querySelector<HTMLElement>('.ev :is(.tools .catalogue, .orb.tools)')?.focus({ preventScroll: true });
    },
    [],
  );
}

function Panel({ category, chip }: { category: EditorCategory; chip: AssetsChip }) {
  const { gameId, editor, size, fold, subcategory, settings, open: openChip } = useEditorShell();
  const { opener, onUpload, hide } = useCatalogueOpen();
  const attach = useAttach();
  const target = usePlaceTarget();
  /* An upright phone has no room for both: once a piece stands in the room, the room is in front. */
  const drag = useCardDrag(
    target && {
      ...target,
      async land(point) {
        const landed = await target.land(point);
        if (landed && size === 'portrait') hide();
        return landed;
      },
    },
    /* A card in hand belongs to the open chip, so the chip is open before the card is picked. */
    () => {
      if (subcategory?.id === chip.id && settings === undefined) return;
      const group = category.subcategories.find(
        (entry) => entry.kind === 'group' && entry.subcategories.some(({ id }) => id === chip.id),
      );
      flushSync(() => openChip(category.id, ...(group ? [group.id] : []), chip.id));
    },
  );
  useFocusAfterwards();
  const { packs, loading } = useCataloguePacks(gameId, chip.catalogue);
  const cardOf = (item: AssetBrowserItem): PlaceCard => ({
    ...{
      id: item.id,
      label: item.name,
      chip,
      icon: chip.icon ?? category.icon,
      item: { id: chip.id, label: item.name },
    },
    ...{ asset: item.id, art: item.id, look: item.id, attachment: item },
  });
  return (
    <EditorAssetBrowser
      label="Catalogue"
      gameId={gameId}
      game={editor.game}
      opener={opener}
      host={editor.compareRoot?.closest<HTMLElement>('.edit-workspace') ?? undefined}
      beside={size !== 'portrait'}
      cards={drag.cards}
      tools={
        onUpload && (
          <GlassOrb
            size="sm"
            className="editor-asset-browser-upload"
            aria-label="Attach files"
            onClick={() => {
              hide();
              onUpload();
            }}
          >
            <Icon name="paperclip" />
          </GlassOrb>
        )
      }
      initialPath={chip.catalogue?.path}
      initialPacks={packs}
      loading={loading}
      initialScope="all"
      readOnly={editor.session.readOnly}
      carry={{
        press(item, event: PointerEvent) {
          drag.press(cardOf(item), event);
        },
        tapped: drag.tapped,
      }}
      onAttach={
        attach &&
        ((items) => {
          hide();
          fold(true);
          attach(items);
        })
      }
      onClose={hide}
    />
  );
}
