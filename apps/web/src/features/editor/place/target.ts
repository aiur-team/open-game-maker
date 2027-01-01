import type { PagePoint } from '../canvas-view';
import { useOpenMap } from '../map/open-map';
import { usePlace } from '../scenes/scene-here';
import { useEditorShell } from '../shell';
import type { Drag } from '../tools/press';
import type { PlaceCard } from './cards';
import { arenaCanvas, levelCanvas } from './game-canvas';
import { hereCanvas } from './here-canvas';
import { emptyHand, usePlacing, type CardCanvas } from './placing';
import { useSceneCanvas } from './scene-canvas';

/** Where the open category puts its cards. */
export type PlaceTarget = Omit<CardCanvas, 'brush'> & {
  /** The picked card. */
  card?: PlaceCard;
  /** Paints with it, while it does. */
  brush?(from: PagePoint): Drag;
  pick(card: PlaceCard): void;
  putDown(): void;
  /** Opens the list of map scenes, once the running game refused a card that only a scene takes. */
  openScenes?(): void;
  /** Place the picked card there and select the new thing. Where it is refused, do nothing and show why. */
  land(point: PagePoint): Promise<boolean>;
};

function useCardCanvas(): CardCanvas | undefined {
  const shell = useEditorShell();
  const openScene = useSceneCanvas();
  const onMap = useOpenMap((open) => open.map !== undefined);
  const place = usePlace();
  const canvas = shell.category?.canvas;
  if (canvas === undefined) return undefined;
  if (canvas === 'arena') return arenaCanvas(shell);
  if (place) return hereCanvas(shell, place);
  /* An open scene lies over the level. */
  return canvas === 'scene' || onMap ? openScene : levelCanvas(shell);
}

export function usePlaceTarget(): PlaceTarget | undefined {
  const { category, editor, open, scene, setTool } = useEditorShell();
  const { arena } = editor;
  const canvas = useCardCanvas();
  const pressed = usePlacing((state) => state.card);
  const missed = usePlacing((state) => state.missed);
  if (!canvas) return undefined;
  const inArena = category?.canvas === 'arena';
  // The arena keeps what is picked for it too.
  const card = inArena && arena?.selected !== pressed?.item.id ? undefined : pressed;
  const scenes = category?.canvas === 'level' && category.subcategories.find(({ kind }) => kind === 'scenes');
  const putDown = () => {
    emptyHand();
    arena?.disarm();
  };
  return {
    ...canvas,
    card,
    brush: card && canvas.brush?.(card),
    pick(next) {
      usePlacing.setState(({ brush }) => ({ brush, card: { ...next } }), true);
      setTool('select');
      if (inArena) arena?.select(next.item, next.asset);
    },
    putDown,
    openScenes: missed && scenes && scene === undefined ? () => open(category.id, scenes.id) : undefined,
    async land(point) {
      const { card, spot, landing } = usePlacing.getState();
      if (!card || landing) return false;
      usePlacing.setState({ landing: true, missed: undefined });
      const { contents } = canvas;
      const inHand = () => usePlacing.getState().card === card;
      // A refusal can be out of date by now, or the game was too slow to answer.
      const known = spot?.place && spot.x === point.x && spot.y === point.y && spot.contents === contents;
      const { place, cell } = known ? spot : await canvas.look(card, point);
      if (!inHand()) return false;
      const select = await place?.();
      if (select) {
        if (inHand()) putDown();
        select();
      } else if (inHand()) {
        const spot = { ...point, cell, contents };
        usePlacing.setState({ landing: undefined, missed: true, aim: point, spot });
      }
      return select !== undefined;
    },
  };
}
