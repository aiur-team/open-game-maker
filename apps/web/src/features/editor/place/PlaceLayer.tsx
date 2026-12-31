import { useEffect, useRef, useState, type ReactNode } from 'react';

import { CatalogueTileImage } from '../../../components/glass/Catalogue';
import '../../../components/glass/glass-editor-canvas.css';
import '../../../components/glass/glass-editor-place.css';
import { FocusZone, isTyping, useFocusable } from '../../../lib/input';
import { stepCursor, type NormalizedPoint } from '../canvas';
import type { PagePoint } from '../canvas-view';
import { EDITOR_FOCUS_ZONES } from '../focus';
import { useOpenMap } from '../map/open-map';
import { EditorIcon, EditorOverlay, useEditorShell } from '../shell';
import { AttachThing } from './attach';
import type { PlaceCard } from './cards';
import { useFigure, type Figure } from './figure';
import { useMapPresses } from './map-presses';
import { keepHeld, useGameHeld } from './game-held';
import { aimAt, emptyHand, usePlacing, type Spot } from './placing';
import { useSway } from './sway';
import { usePlaceTarget, type PlaceTarget } from './target';

/** A game on an older core gets 120 messages a second through, and a drag is not all it reports. */
const ASK_MS = 33;

/**
 * The picked card over the running game or an open map scene (V2PlaceDrag, V2SceneCrypt): its ghost where it would land,
 * red where it is refused, the held thing itself during a drag, and a surface that takes the tap, the mouse or the
 * keyboard's cursor.
 */
export function PlaceLayer() {
  const { dragging, editor, tool } = useEditorShell();
  const { near, held, aim, spot, drawn } = usePlacing();
  const target = usePlaceTarget();
  const onMap = useOpenMap((open) => open.map !== undefined);
  const studio = useRef<HTMLCanvasElement>(null);
  const card = target?.ready ? target.card : undefined;
  const figure = useFigure(near ?? card, studio);
  useOpenArena();
  useSpot(target, card, aim);
  useGameHeld(target, card);
  useMapPresses(target, onMap && card !== undefined);
  usePutDownKey(target, card !== undefined && !dragging);
  usePutDownWithCards();
  useSelectionInLayout();
  const focusable = !editor.arena?.focusSuspended;
  return (
    <div className={onMap ? 'ogm-board cat ev-canvas on-map' : 'ogm-board cat ev-canvas'}>
      <canvas ref={studio} className="studio" aria-hidden="true" />
      {card ? null : <AttachThing />}
      {card && target ? (
        <FocusZone id={EDITOR_FOCUS_ZONES.canvas} focusable={focusable}>
          {dragging ? (
            /* A second finger on the game gives the thing up, so while the game draws it, the game gets no presses. */
            target.draws && <div className="surface" aria-hidden="true" />
          ) : (
            /* Hand moves the picture with a card in hand, and an open map takes its own presses. */
            <Surface card={card} target={target} focusable={focusable} through={onMap || tool === 'hand'} />
          )}
          {aim && (spot || !onMap) ? (
            <Ghost aim={aim} spot={spot} painting={target.brush !== undefined} hangs={!held}>
              {drawn ? null : <Thing card={card} figure={figure} />}
            </Ghost>
          ) : null}
          {held && !drawn ? (
            <EditorOverlay>
              <Held card={card} figure={figure} at={held} />
            </EditorOverlay>
          ) : null}
        </FocusZone>
      ) : null}
    </div>
  );
}

function Surface({
  card,
  target,
  focusable,
  through,
}: {
  card: PlaceCard;
  target: PlaceTarget;
  focusable: boolean;
  through: boolean;
}) {
  const { ref } = useFocusable({ focusable });
  const [cursor, setCursor] = useState<NormalizedPoint>({ x: 0.5, y: 0.5 });
  const onPage = ({ x, y }: NormalizedPoint) => {
    const { left, top, width, height } = (ref.current as HTMLElement).getBoundingClientRect();
    return { x: left + x * width, y: top + y * height };
  };
  const press = (point: PagePoint) => {
    if (target.brush) target.brush(point).end(point);
    else {
      const release = keepHeld();
      void target.land(point).then((landed) => release(landed ? 'dropped' : 'cancelled'));
    }
  };
  return (
    <div
      ref={ref}
      className="surface"
      style={through ? { pointerEvents: 'none' } : undefined}
      role="application"
      aria-label={`Place ${card.label}`}
      tabIndex={focusable ? 0 : -1}
      onFocus={() => {
        if (document.documentElement.dataset.focusInput !== 'pointer') aimAt(onPage(cursor));
      }}
      onBlur={() => aimAt()}
      onPointerMove={(event) => {
        if (event.pointerType === 'mouse') aimAt({ x: event.clientX, y: event.clientY });
      }}
      onPointerLeave={() => aimAt()}
      onClick={(event) => press({ x: event.clientX, y: event.clientY })}
      onKeyDown={(event) => {
        const moved = stepCursor(cursor, event.key);
        if (moved) {
          setCursor(moved);
          aimAt(onPage(moved));
        } else if (event.key === 'Enter') press(onPage(cursor));
        else return;
        event.preventDefault();
        event.stopPropagation();
      }}
    />
  );
}

/**
 * The mark's box on the page and its shape: the boards' diamond with its middle on the spot, or the cell the card is for.
 * A brush fills the cell (V2SceneFloors). A thing stands on it, a little inside (V2SceneCrypt).
 */
function markOf(aim: PagePoint, painting: boolean, cell?: readonly PagePoint[]) {
  if (!cell)
    return {
      x: aim.x - 50,
      y: aim.y - 25,
      width: 100,
      height: 50,
      box: { wide: 100, high: 50 },
      points: '50,1 99,25 50,49 1,25',
    };
  const xs = cell.map((corner) => corner.x);
  const ys = cell.map((corner) => corner.y);
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  const [wide, high] = [Math.max(...xs) - left, Math.max(...ys) - top];
  const share = painting ? 1 : 7 / 8;
  const [width, height] = [wide * share, high * share];
  /* The line is drawn inside the shape, as on the boards. A thing's is drawn 100 wide, like the diamond. */
  const box = { wide: painting ? width : 100, high: painting ? height : (100 * height) / width };
  const along = (part: number, size: number) => 1 + part * (size - 2);
  const points = cell.map(
    (corner) => `${along((corner.x - left) / wide, box.wide)},${along((corner.y - top) / high, box.high)}`,
  );
  const [x, y] = [left + (wide - width) / 2, top + (high - height) / 2];
  return { x, y, width, height, box, points: points.join(' ') };
}

/** The mark on the floor: V2PlaceDrag's, with the thing standing on it, or V2SceneFloors' cell under the brush. */
function Ghost({
  aim,
  spot,
  painting,
  hangs,
  children,
}: {
  aim: PagePoint;
  spot?: Spot;
  painting: boolean;
  /** It is the only picture of the thing in hand, not where a dragged one would land. */
  hangs: boolean;
  children: ReactNode;
}) {
  const stage = useEditorShell().editor.compareRoot;
  const element = useSway(aim, hangs && !painting);
  // The layer is inside the stage's border.
  const { left, top } = stage?.getBoundingClientRect() ?? { left: 0, top: 0 };
  const { x, y, width, height, box, points } = markOf(aim, painting, spot?.cell);
  return (
    <div
      ref={element}
      className="gst"
      data-refused={(spot && !spot.place) || undefined}
      aria-hidden="true"
      style={{
        left: x + width / 2 - left - (stage?.clientLeft ?? 0),
        top: y + height - top - (stage?.clientTop ?? 0),
        width,
        height: width,
      }}
    >
      <svg viewBox={`0 0 ${box.wide} ${box.high}`}>
        <polygon
          points={points}
          fill="var(--acc)"
          fillOpacity={painting ? '.3' : '.28'}
          stroke="var(--acc)"
          strokeWidth="2"
          strokeDasharray={painting ? undefined : '6 4'}
        />
      </svg>
      {painting ? null : children}
    </div>
  );
}

function Held({ card, figure, at }: { card: PlaceCard; figure?: Figure; at: PagePoint }) {
  const element = useSway(at);
  const [origin, setOrigin] = useState({ left: 0, top: 0 });
  useEffect(() => {
    const overlay = element.current?.parentElement;
    if (overlay) setOrigin(overlay.getBoundingClientRect());
  }, []);
  return (
    <div ref={element} className="held" aria-hidden="true" style={{ left: at.x - origin.left, top: at.y - origin.top }}>
      <Thing card={card} figure={figure} />
    </div>
  );
}

/**
 * What the card holds, without a card around it. The catalogue's picture of a model has a ground, so until its figure is
 * there it is its icon.
 */
function Thing({ card, figure }: { card: PlaceCard; figure?: Figure }) {
  const { image, imageMode } = card.attachment;
  const [broken, setBroken] = useState<string>();
  if (figure) return <Moving figure={figure} />;
  const pixel = imageMode === 'pixel';
  if (image && image !== broken && (pixel || card.look === undefined))
    return <CatalogueTileImage src={image} className={pixel ? 'px' : undefined} onError={() => setBroken(image)} />;
  return <EditorIcon name={card.icon} size={28} />;
}

function Moving({ figure }: { figure: Figure }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    const start = performance.now();
    let request = 0;
    const draw = (now: number) => {
      context.clearRect(0, 0, figure.width, figure.height);
      figure.paint(context, Math.max(0, now - start) / 1000);
      request = requestAnimationFrame(draw);
    };
    draw(start);
    return () => cancelAnimationFrame(request);
  }, [figure]);
  return (
    <canvas ref={canvas} width={figure.width} height={figure.height} className={figure.pixel ? 'px' : undefined} />
  );
}

/**
 * The arena is on screen while its category is open and the game is not running (V2CellarArena). A link to a scene shows
 * that scene until the creator opens a category.
 */
function useOpenArena() {
  const { category, scene, playing, editor } = useEditorShell();
  const { arena, bar, session } = editor;
  const linked = useRef(scene);
  if (category?.canvas !== 'arena') linked.current = undefined;
  const free = arena?.available && !arena.recoveryRequired && !bar.disabled && !session.readOnly;
  const missing =
    category?.canvas === 'arena' && (scene === undefined || scene !== linked.current) && !playing && !arena?.active;
  const latest = useRef(arena);
  latest.current = arena;
  useEffect(() => {
    if (free && missing) latest.current?.open();
  }, [free, missing]);
}

/**
 * Asks the canvas about the point under the card: one question at a time, always about the newest, and again once
 * something on the canvas changed.
 */
function useSpot(target: PlaceTarget | undefined, card: PlaceCard | undefined, aim: PagePoint | undefined) {
  const contents = target?.contents;
  const latest = useRef(target);
  latest.current = target;
  const asking = useRef(false);
  useEffect(() => {
    if (!card || !aim || asking.current) return;
    asking.current = true;
    const ask = async () => {
      for (;;) {
        const { card, aim, spot } = usePlacing.getState();
        if (!latest.current || !card || !aim) return;
        /* A thing that the game draws is asked about with its picture (useGameHeld). */
        if (latest.current.draws) return;
        const { contents, look } = latest.current;
        if (spot?.x === aim.x && spot.y === aim.y && spot.contents === contents) return;
        const said = await look(card, aim);
        const now = usePlacing.getState();
        if (now.card === card && now.aim) usePlacing.setState({ spot: { ...said, ...aim, contents } });
        await new Promise((resolve) => setTimeout(resolve, ASK_MS));
      }
    };
    void ask().finally(() => {
      asking.current = false;
    });
  }, [card, aim, contents]);
}

/** Escape puts the card down, unless something nearer took the key or someone is typing. */
function usePutDownKey(target: PlaceTarget | undefined, active: boolean) {
  const latest = useRef(target);
  latest.current = target;
  useEffect(() => {
    if (!active) return;
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || isTyping(event)) return;
      event.preventDefault();
      latest.current?.putDown();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [active]);
}

/** A card is in hand while the panel is at its cards, folded or not. A tap must not place what has gone out of sight. */
function usePutDownWithCards() {
  const { editor, subcategory, settings } = useEditorShell();
  const card = usePlacing((state) => state.card);
  const latest = useRef(editor.arena);
  latest.current = editor.arena;
  const gone = card !== undefined && (card.chip.id !== subcategory?.id || settings !== undefined);
  useEffect(() => {
    if (!gone) return;
    emptyHand();
    latest.current?.disarm();
  }, [gone]);
  useEffect(() => emptyHand, []);
}

/** The game can refuse a thing after it was placed. What has left the layout is not selected any more. */
function useSelectionInLayout() {
  const { editor, sessionStore } = useEditorShell();
  const { arena, frame } = editor;
  const layout = arena?.layout;
  const before = useRef(layout);
  useEffect(() => {
    const left = before.current?.filter(({ id }) => !layout?.some((thing) => thing.id === id)) ?? [];
    before.current = layout;
    const { selection, setSelection } = sessionStore.getState();
    if (!left.some(({ id }) => selection.includes(id))) return;
    const rest = selection.filter((id) => !left.some((thing) => thing.id === id));
    setSelection(rest);
    frame?.select(rest);
  }, [layout, frame, sessionStore]);
}
