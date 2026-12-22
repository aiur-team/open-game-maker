import { framePoint, type PagePoint } from '../canvas-view';
import { useEditorShell } from '../shell';
import type { PlaceCard } from './cards';
import { usePlacing } from './placing';

/** Where the open category puts its cards. */
export type PlaceTarget = {
  /** Cards can be picked and placed now. */
  ready: boolean;
  /** What the canvas could not do last. */
  error?: string;
  /** The picked card. */
  card?: PlaceCard;
  pick(card: PlaceCard): void;
  putDown(): void;
  /** Whether the game takes a card at this point. */
  takes(card: PlaceCard, point: PagePoint): Promise<boolean>;
  /** Place the picked card there and select the new thing. Where the game refuses it, do nothing and show why. */
  land(point: PagePoint): Promise<boolean>;
};

export function usePlaceTarget(): PlaceTarget | undefined {
  const { category, editor, sessionStore, setTool } = useEditorShell();
  const pressed = usePlacing((state) => state.card);
  const { arena, compareRoot, frame, session } = editor;
  if (category?.canvas !== 'arena' || !arena) return undefined;
  const putDown = () => {
    usePlacing.setState({}, true);
    arena.disarm();
  };
  const takes = async (card: PlaceCard, point: PagePoint) => {
    const spot = framePoint(compareRoot, point);
    const position = spot && (await frame?.project(spot.x, spot.y, card.asset ?? card.item.id).catch(() => null));
    return position != null;
  };
  return {
    ready: arena.available && !arena.playing && !arena.recoveryRequired && !session.readOnly,
    error: arena.error,
    card: pressed && arena.selected === pressed.item.id ? pressed : undefined,
    pick(card) {
      usePlacing.setState({ card: { ...card } }, true);
      setTool('select');
      arena.select(card.item, card.asset);
    },
    putDown,
    takes,
    async land(point) {
      const { card, spot, landing } = usePlacing.getState();
      if (!card || landing) return false;
      usePlacing.setState({ landing: true });
      const inHand = () => usePlacing.getState().card === card;
      // A refusal can be out of date by now, or the game was too slow to answer.
      const free = spot?.x === point.x && spot.y === point.y && !spot.refused;
      const refused = !free && !(await takes(card, point));
      if (!inHand()) return false;
      const at = refused ? undefined : framePoint(compareRoot, point);
      const id = at && (await arena.place(at));
      if (id) {
        if (inHand()) putDown();
        sessionStore.getState().setSelection([id]);
        frame?.select([id]);
      } else if (inHand()) usePlacing.setState({ landing: undefined, aim: point, spot: { ...point, refused: true } });
      return id !== undefined;
    },
  };
}
