import { useEditorShell } from '../shell';
import type { PlaceCard } from './cards';
import { framePoint } from './frame-point';
import { usePlacing, type PagePoint } from './placing';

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
    const { x, y } = framePoint(compareRoot, point);
    const position = await frame?.project(x, y, card.asset ?? card.item.id).catch(() => null);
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
      const known = spot?.x === point.x && spot.y === point.y;
      const refused = known ? spot.refused : !(await takes(card, point));
      if (!inHand()) return false;
      const id = refused ? undefined : await arena.place(framePoint(compareRoot, point));
      if (id) {
        if (inHand()) putDown();
        sessionStore.getState().setSelection([id]);
        frame?.select([id]);
      } else if (inHand()) usePlacing.setState({ landing: undefined, aim: point, spot: { ...point, refused: true } });
      return id !== undefined;
    },
  };
}
