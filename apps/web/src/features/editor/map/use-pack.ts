import { useContext, useMemo } from 'react';

import type { SceneDoc } from '@ogm/contracts/browser';

import { EditorShellContext } from '../shell/context';
import { blocksOf, withBlocks, type Blocks } from './blocks';
import { packFor, type Sprites } from './pack';

/** The blocks of the game's items without an asset. The same object until one of them changes. */
export function useBlocks(): Blocks {
  const text = JSON.stringify(blocksOf(useContext(EditorShellContext)?.categories));
  return useMemo(() => JSON.parse(text) as Blocks, [text]);
}

/** How the open scene is drawn, once it and its sprites are read. */
export function usePack(doc: SceneDoc | undefined, sprites: Sprites | undefined) {
  const blocks = useBlocks();
  return useMemo(() => {
    const pack = doc && sprites && packFor(doc, sprites);
    return pack && withBlocks(pack, blocks);
  }, [doc?.packAdapter, doc?.layers, sprites, blocks]);
}
