import { useContext, useMemo } from 'react';

import { editorSubcategories, type EditorCategory, type SceneDoc } from '@ogm/contracts/browser';

import { EditorShellContext } from '../shell/context';
import { blocksOf, withBlocks, type Blocks } from './blocks';
import { packFor, type Sprites } from './pack';

/** The blocks of these categories' items without an asset. The same object until one of them changes. */
function useBlocksOf(categories: readonly EditorCategory[] | undefined): Blocks {
  const text = JSON.stringify(blocksOf(categories));
  return useMemo(() => JSON.parse(text) as Blocks, [text]);
}

/** The blocks of the game, for the parts inside the editor's shell. */
export const useBlocks = (): Blocks => useBlocksOf(useContext(EditorShellContext)?.categories);

/** Whether a game's scenes are levels seen from the side. */
export const isSide = (categories: readonly EditorCategory[] = []) =>
  categories.flatMap(editorSubcategories).some((chip) => chip.kind === 'scenes' && chip.view === 'side');

/** Whether the game's scenes are levels seen from the side, for the same parts. */
export const useSide = (): boolean => isSide(useContext(EditorShellContext)?.categories);

/** How the open scene is drawn, once it and its sprites are read. */
export function usePack(
  doc: SceneDoc | undefined,
  sprites: Sprites | undefined,
  categories: readonly EditorCategory[] | undefined,
) {
  const blocks = useBlocksOf(categories);
  const side = isSide(categories);
  return useMemo(() => {
    const pack = doc && sprites && packFor(doc, sprites, side);
    return pack && withBlocks(pack, blocks);
  }, [doc?.packAdapter, doc?.layers, sprites, blocks, side]);
}
