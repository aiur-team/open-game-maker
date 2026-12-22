import { useQuery } from '@tanstack/react-query';

import { editorSubcategories, type EditorCategory } from '@ogm/contracts/browser';

import { asBrowserItem } from '../../../components/asset-browser/data';
import { CatalogueIcon, GlassBoardButton, type AssetBrowserItem } from '../../../components/glass';
import { catalogueAsset } from '../../../routes/catalogue/api';
import { useThingBox } from '../canvas-view';
import { usePanelNavigation } from '../panel-navigation';
import { useEditorShell } from '../shell';
import { useItemPictures } from './approved-assets';
import { itemAttachment } from './cards';

/** Puts assets and things into the next message and opens the chat. Nothing while the chat cannot change the game. */
export function useAttach() {
  const { onAttachAssets, agentEditDisabledReason } = useEditorShell().editor;
  const { openChat, chatDisabledReason } = usePanelNavigation();
  if (!onAttachAssets || agentEditDisabledReason || chatDisabledReason) return undefined;
  return (assets: readonly AssetBrowserItem[]) => {
    onAttachAssets(assets);
    openChat?.();
  };
}

/** The game's own thing with this id, and where it is declared first. An id is only unique within its category. */
function declaredItem(categories: readonly EditorCategory[], id: string | undefined) {
  for (const category of id === undefined ? [] : categories)
    for (const chip of editorSubcategories(category)) {
      const item = chip.kind === 'assets' ? chip.items?.find((entry) => entry.id === id) : undefined;
      if (item) return { category: category.id, chip: chip.id, item };
    }
  return undefined;
}

/** What a thing in the arena is in the chat: its approved asset, or the game's own item. */
function useThing(id: string | undefined): AssetBrowserItem | undefined {
  const { categories, category, editor } = useEditorShell();
  const thing = editor.arena?.layout.find((placed) => placed.id === id);
  const asset = useQuery({
    queryKey: ['catalogue-asset', thing?.asset],
    queryFn: ({ signal }) => catalogueAsset(thing!.asset!, signal),
    enabled: thing?.asset !== undefined,
    staleTime: 300_000,
    retry: false,
  }).data;
  const own = declaredItem(
    category ? [category, ...categories] : categories,
    thing?.asset === undefined ? thing?.enemy : undefined,
  );
  const pictures = useItemPictures(own ? [own.item] : undefined);
  if (own) return itemAttachment(own.category, own.chip, own.item, pictures);
  return asset && asBrowserItem(asset);
}

/** V2PlaceDrop's message button beside the one selected thing. */
export function AttachThing() {
  const { editor, playing } = useEditorShell();
  const { selection } = editor.session;
  const id = selection.length === 1 && !playing ? selection[0] : undefined;
  const box = useThingBox(id);
  const thing = useThing(id);
  const attach = useAttach();
  if (!box || !thing || !attach) return null;
  return (
    <div className="ent" style={box}>
      <GlassBoardButton className="hdl msg" aria-label="Attach to the chat" onClick={() => attach([thing])}>
        <CatalogueIcon name="message" size={18} />
      </GlassBoardButton>
    </div>
  );
}
