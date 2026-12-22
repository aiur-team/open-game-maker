import { useEffect, useRef, useState } from 'react';

import { CatalogueTileImage } from '../../../components/glass/Catalogue';
import '../../../components/glass/glass-editor-canvas.css';
import '../../../components/glass/glass-editor-place.css';
import { FocusZone, useFocusable } from '../../../lib/input';
import { stepCursor, type NormalizedPoint } from '../canvas';
import type { PagePoint } from '../canvas-view';
import { EDITOR_FOCUS_ZONES } from '../focus';
import { EditorIcon, EditorOverlay, useEditorShell } from '../shell';
import { AttachThing } from './attach';
import type { PlaceCard } from './cards';
import { useFigure, type Figure } from './figure';
import { usePlacing } from './placing';
import { usePlaceTarget, type PlaceTarget } from './target';

/** A game on an older core gets 120 messages a second through, and a drag is not all it reports. */
const ASK_MS = 33;

/**
 * The picked card over the running game (V2PlaceDrag): its ghost where it would land, red where the game refuses it, the
 * held thing itself during a drag, and a surface that takes the tap, the mouse or the keyboard's cursor.
 */
export function PlaceLayer() {
  const { dragging, editor } = useEditorShell();
  const { near, held, aim, spot } = usePlacing();
  const target = usePlaceTarget();
  const studio = useRef<HTMLCanvasElement>(null);
  const card = target?.ready ? target.card : undefined;
  const figure = useFigure(near ?? card, studio);
  useOpenArena();
  useSpot(target, card, aim);
  usePutDownKey(target, card !== undefined && !dragging);
  usePutDownWithCards(target);
  useSelectionInLayout();
  const focusable = !editor.arena?.focusSuspended;
  return (
    <div className="ogm-board cat ev-canvas">
      <canvas ref={studio} className="studio" aria-hidden="true" />
      <AttachThing />
      {card && target ? (
        <FocusZone id={EDITOR_FOCUS_ZONES.canvas} focusable={focusable}>
          {dragging ? null : <Surface card={card} target={target} focusable={focusable} />}
          {aim ? <Ghost card={card} figure={figure} aim={aim} refused={spot?.refused} /> : null}
          {held ? (
            <EditorOverlay>
              <Held card={card} figure={figure} at={held} />
            </EditorOverlay>
          ) : null}
        </FocusZone>
      ) : null}
    </div>
  );
}

function Surface({ card, target, focusable }: { card: PlaceCard; target: PlaceTarget; focusable: boolean }) {
  const { tool } = useEditorShell();
  const { ref } = useFocusable({ focusable });
  const [cursor, setCursor] = useState<NormalizedPoint>({ x: 0.5, y: 0.5 });
  const aim = (point?: PagePoint) => usePlacing.setState({ aim: point });
  const onPage = ({ x, y }: NormalizedPoint) => {
    const { left, top, width, height } = (ref.current as HTMLElement).getBoundingClientRect();
    return { x: left + x * width, y: top + y * height };
  };
  return (
    <div
      ref={ref}
      className="surface"
      // Hand moves the picture with a card in hand.
      style={tool === 'hand' ? { pointerEvents: 'none' } : undefined}
      role="application"
      aria-label={`Place ${card.label}`}
      tabIndex={focusable ? 0 : -1}
      onFocus={() => {
        if (document.documentElement.dataset.focusInput !== 'pointer') aim(onPage(cursor));
      }}
      onBlur={() => aim()}
      onPointerMove={(event) => {
        if (event.pointerType === 'mouse') aim({ x: event.clientX, y: event.clientY });
      }}
      onPointerLeave={() => aim()}
      onClick={(event) => void target.land({ x: event.clientX, y: event.clientY })}
      onKeyDown={(event) => {
        const moved = stepCursor(cursor, event.key);
        if (moved) {
          setCursor(moved);
          aim(onPage(moved));
        } else if (event.key === 'Enter') void target.land(onPage(cursor));
        else return;
        event.preventDefault();
        event.stopPropagation();
      }}
    />
  );
}

/** V2PlaceDrag's mark on the floor, with the middle of its diamond on the spot. */
function Ghost({
  card,
  figure,
  aim,
  refused,
}: {
  card: PlaceCard;
  figure?: Figure;
  aim: PagePoint;
  refused?: boolean;
}) {
  const stage = useEditorShell().editor.compareRoot;
  // The layer is inside the stage's border.
  const { left, top } = stage?.getBoundingClientRect() ?? { left: 0, top: 0 };
  return (
    <div
      className="gst"
      data-refused={refused || undefined}
      aria-hidden="true"
      style={{ left: aim.x - left - (stage?.clientLeft ?? 0), top: aim.y - top - (stage?.clientTop ?? 0) }}
    >
      <svg viewBox="0 0 100 50">
        <polygon
          points="50,1 99,25 50,49 1,25"
          fill="var(--acc)"
          fillOpacity=".28"
          stroke="var(--acc)"
          strokeWidth="2"
          strokeDasharray="6 4"
        />
      </svg>
      <Thing card={card} figure={figure} />
    </div>
  );
}

function Held({ card, figure, at }: { card: PlaceCard; figure?: Figure; at: PagePoint }) {
  const element = useRef<HTMLDivElement>(null);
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

/** What the card holds, without a card around it. A model's picture has a ground, so until its figure is there it is its icon. */
function Thing({ card, figure }: { card: PlaceCard; figure?: Figure }) {
  const { image, imageMode } = card.attachment;
  if (figure) return <Moving figure={figure} />;
  if (image && imageMode === 'pixel') return <CatalogueTileImage src={image} className="px" />;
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
 * Asks the game about the point under the card: one question at a time, always about the newest, and again once
 * something was placed or taken away.
 */
function useSpot(target: PlaceTarget | undefined, card: PlaceCard | undefined, aim: PagePoint | undefined) {
  const layout = useEditorShell().editor.arena?.layout;
  const latest = useRef(target);
  latest.current = target;
  const asking = useRef(false);
  useEffect(() => usePlacing.setState({ spot: undefined }), [layout]);
  useEffect(() => {
    if (!card || !aim || asking.current) return;
    asking.current = true;
    const ask = async () => {
      for (;;) {
        const { card, aim, spot } = usePlacing.getState();
        if (!latest.current || !card || !aim || (spot?.x === aim.x && spot.y === aim.y)) return;
        const refused = !(await latest.current.takes(card, aim));
        if (usePlacing.getState().card === card) usePlacing.setState({ spot: { ...aim, refused } });
        await new Promise((resolve) => setTimeout(resolve, ASK_MS));
      }
    };
    void ask().finally(() => {
      asking.current = false;
    });
  }, [card, aim, layout]);
}

/** Escape puts the card down, unless something nearer took the key. */
function usePutDownKey(target: PlaceTarget | undefined, active: boolean) {
  const latest = useRef(target);
  latest.current = target;
  useEffect(() => {
    if (!active) return;
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      latest.current?.putDown();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [active]);
}

/** A card is in hand while the panel is at its cards, folded or not. A tap must not place what has gone out of sight. */
function usePutDownWithCards(target: PlaceTarget | undefined) {
  const { subcategory, settings } = useEditorShell();
  const latest = useRef(target);
  latest.current = target;
  const gone = target?.card !== undefined && (target.card.chip !== subcategory || settings !== undefined);
  useEffect(() => {
    if (gone) latest.current?.putDown();
  }, [gone]);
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
