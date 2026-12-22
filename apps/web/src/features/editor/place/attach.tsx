import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';

import { editorSubcategories, type EditorCategory } from '@ogm/contracts/browser';

import { asBrowserItem } from '../../../components/asset-browser/data';
import { CatalogueIcon, GlassBoardButton, type AssetBrowserItem } from '../../../components/glass';
import { catalogueAsset } from '../../../routes/catalogue/api';
import { useThingBox } from '../canvas-view';
import { usePanelNavigation } from '../panel-navigation';
import { sceneList, sceneName } from '../scenes/scene-api';
import { useEditorShell, type EditorShell } from '../shell';
import { usePlacedThings } from '../tools/placed-things';
import { useItemPictures } from './approved-assets';
import { itemAttachment, type Item } from './cards';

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

/** Lets a message sent beside the editor say which map scene is open, by its name and id. */
export function useSceneInChat(onMap: boolean) {
  const { gameId, scene: open } = useEditorShell();
  const { inView } = usePanelNavigation();
  const id = onMap ? open : undefined;
  const listed = useQuery({ ...sceneList(gameId), enabled: Boolean(inView && id), staleTime: Infinity }).data;
  const name = id && sceneName(listed?.find((scene) => scene.id === id) ?? { id });
  useEffect(() => {
    if (!inView || !id || !name) return;
    /* The API takes one line of 120 characters without markup. */
    const words = name.replace(/["<>\r\n]/gu, ' ').slice(0, 117 - id.length);
    inView.current = { scene: `${words} (${id})` };
    return () => void (inView.current = undefined);
  }, [inView, id, name]);
}

/** The game's own thing that is the one looked for, and where it is declared first. */
function declaredItem(categories: readonly EditorCategory[], isIt: (item: Item) => boolean) {
  for (const category of categories)
    for (const chip of editorSubcategories(category)) {
      const item = chip.kind === 'assets' ? chip.items?.find(isIt) : undefined;
      if (item) return { category: category.id, chip: chip.id, item };
    }
  return undefined;
}

/** What was placed under an id, in the arena or in the level: the game's own item, or an approved asset. */
function placedAs(
  { arena, session }: EditorShell['editor'],
  id: string | undefined,
): { item?: string; asset?: string } {
  const thing = arena?.layout.find((placed) => placed.id === id);
  if (thing) return thing.asset === undefined ? { item: thing.enemy } : { asset: thing.asset };
  const prefab = id === undefined ? undefined : session.doc.entities[id]?.prefab;
  return prefab?.startsWith('scenery:') ? { asset: prefab.slice('scenery:'.length) } : { item: prefab };
}

/** What a placed thing is in the chat. A piece of a map scene has only its asset. */
function useThing(id: string | undefined, piece: string | undefined): AssetBrowserItem | undefined {
  const { gameId, categories, category, editor } = useEditorShell();
  const { asset: placed, item } = piece === undefined ? placedAs(editor, id) : { asset: piece };
  const asset = useQuery({
    queryKey: ['catalogue-asset', placed],
    queryFn: ({ signal }) => catalogueAsset(placed!, signal),
    enabled: placed !== undefined,
    staleTime: 300_000,
    retry: false,
  }).data;
  /* An id is only unique within its category. */
  const own = declaredItem(category ? [category, ...categories] : categories, (declared) =>
    piece === undefined ? declared.id === item : declared.asset === piece,
  );
  const pictures = useItemPictures(gameId, own ? [own.item] : undefined);
  if (own) return itemAttachment(own.category, own.chip, own.item, pictures);
  return asset && asBrowserItem(asset);
}

/** V2PlaceDrop's message button beside the one selected thing. */
export function AttachThing() {
  const { playing } = useEditorShell();
  const { map, selection, thing: find } = usePlacedThings();
  const id = selection.length === 1 && !playing ? selection[0] : undefined;
  const inGame = useThingBox(id);
  const box = (id !== undefined && map?.box(id)) || inGame;
  const thing = useThing(id, find(id)?.asset);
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
