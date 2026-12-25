const glides = new Map<Animation, number>();
const GLIDE_TIMEOUT_MS = 450;

function release(animation: Animation): void {
  const timer = glides.get(animation);
  if (timer !== undefined) window.clearTimeout(timer);
  glides.delete(animation);
}

function track(animation: Animation): void {
  if (!animation?.finished) return;
  const timer = window.setTimeout(() => {
    if (!glides.has(animation) || animation.playState === 'paused') return;
    animation.cancel?.();
    glides.delete(animation);
  }, GLIDE_TIMEOUT_MS);
  glides.set(animation, timer);
  void animation.finished.catch(() => undefined).finally(() => release(animation));
}

export function cancelGlides(): void {
  for (const [animation, timer] of glides) {
    window.clearTimeout(timer);
    animation.cancel?.();
  }
  glides.clear();
}

export function fitExitingLayers(container: HTMLElement): void {
  for (const layer of container.querySelectorAll<HTMLElement>('.game-cell-exiting')) {
    const cell = layer.parentElement;
    const oldWidth = Number.parseFloat(layer.style.width);
    const oldHeight = Number.parseFloat(layer.style.height);
    if (!cell || !oldWidth || !oldHeight) continue;
    const next = cell.getBoundingClientRect();
    layer.style.transform = `scale(${next.width / oldWidth}, ${next.height / oldHeight})`;
  }
}

export type TileRects = Map<string, DOMRect>;

export function findGameCell(container: HTMLElement | null, id: string): HTMLElement | null {
  return (
    [...(container?.querySelectorAll<HTMLElement>('[data-game-id]') ?? [])].find(
      (item) => item.dataset.gameId === id,
    ) ?? null
  );
}

function findSpotlight(cell: Element): HTMLElement | null {
  const inline = cell.querySelector<HTMLElement>(':scope > .game-cell-spotlight');
  if (inline) return inline;
  const id = (cell as HTMLElement).dataset?.gameId;
  if (!id) return null;
  const stage = cell.closest('.games-screen')?.querySelector('.games-spotlight-stage');
  return (
    [...(stage?.querySelectorAll<HTMLElement>(':scope > .game-cell-spotlight') ?? [])].find(
      (panel) => panel.dataset.spotlightGameId === id,
    ) ?? null
  );
}

// In landscape the opened game's panel is fixed beside the rail; a transform on its cell would re-anchor it there.
function hasFixedPanel(cell: Element): boolean {
  const panel = findSpotlight(cell);
  return panel !== null && getComputedStyle(panel).position === 'fixed';
}

// Keep transition snapshots stable while the page itself scrolls between captures.
function documentRect(element: Element): DOMRect {
  const rect = element.getBoundingClientRect();
  return new DOMRect(rect.left + window.scrollX, rect.top + window.scrollY, rect.width, rect.height);
}

function offScreen(rect: DOMRect): boolean {
  return rect.bottom < window.scrollY || rect.top > window.scrollY + window.innerHeight;
}

export function measureTiles(container: HTMLElement | null): TileRects {
  return new Map(
    [...(container?.querySelectorAll<HTMLElement>('[data-game-id]') ?? [])].map((tile) => [
      tile.dataset.gameId!,
      documentRect(tile),
    ]),
  );
}

export function glideTiles(container: HTMLElement | null, before: TileRects): void {
  if (!container || before.size === 0 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  for (const tile of container.querySelectorAll<HTMLElement>('[data-game-id]')) {
    const old = before.get(tile.dataset.gameId!);
    if (!old) continue;
    const next = documentRect(tile);
    const dx = old.left - next.left;
    const dy = old.top - next.top;
    const sx = next.width ? old.width / next.width : 1;
    const sy = next.height ? old.height / next.height : 1;
    const phoneOpening = tile.classList.contains('is-selected') && window.matchMedia('(max-width: 600px)').matches;
    // Its cover's glide counts on this cell moving, and the page may not have its scroll place back yet.
    const closing = tile.querySelector(':scope > .game-cell-exiting') !== null;
    if (
      (dx === 0 && dy === 0 && sx === 1 && sy === 1) ||
      (!closing && offScreen(old) && offScreen(next)) ||
      !tile.animate ||
      hasFixedPanel(tile)
    )
      continue;
    // Keep the incoming details legible while the cell changes aspect ratio.
    const copy = tile.classList.contains('is-selected')
      ? tile.querySelector<HTMLElement>('.game-cell-spotlight .games-spotlight-copy')
      : null;
    if (copy?.animate && (sx !== 1 || sy !== 1) && phoneOpening) {
      track(
        copy.animate([{ opacity: 0 }, { opacity: 0, offset: 0.8 }, { opacity: 1 }], {
          duration: 300,
          easing: 'cubic-bezier(.22,1,.36,1)',
        }),
      );
    }
    track(
      tile.animate(
        [
          {
            transformOrigin: 'top left',
            transform: `translate(${dx}px, ${dy}px) scale(${phoneOpening ? 1 : sx}, ${phoneOpening ? 1 : sy})`,
          },
          { transformOrigin: 'top left', transform: 'none' },
        ],
        {
          duration: 300,
          easing: 'cubic-bezier(.22,1,.36,1)',
        },
      ),
    );
  }
}

export type CoverRect = { id: string; rect: DOMRect; clipPath?: string; fixedScroll?: { x: number; y: number } };

function coverInset(art: DOMRect, frame: DOMRect): string | undefined {
  const edges = [
    (frame.top - art.top) / art.height,
    (art.right - frame.right) / art.width,
    (art.bottom - frame.bottom) / art.height,
    (frame.left - art.left) / art.width,
  ];
  if (edges.some((edge) => edge > 0))
    return `inset(${edges.map((edge) => `${Math.max(0, edge * 100).toFixed(2)}%`).join(' ')})`;
}

export function measureCovers(container: HTMLElement | null): Map<string, CoverRect> {
  const covers = new Map<string, CoverRect>();
  for (const cell of container?.querySelectorAll<HTMLElement>('[data-game-id]') ?? []) {
    const host =
      cell.querySelector<HTMLElement>('.game-cover-host') ??
      findSpotlight(cell)?.querySelector<HTMLElement>('.game-cover-host') ??
      null;
    const id = cell.dataset.gameId;
    if (!host || !id) continue;
    const fixedScroll = hasFixedPanel(cell) ? { x: window.scrollX, y: window.scrollY } : undefined;
    // The moving host carries the art's old geometry and the crop that was visible inside the tile.
    const art = host.closest('[data-scroll-parallax]')
      ? host.querySelector('[data-parallax-art]:not([data-painted="false"])')
      : null;
    const frame = documentRect(host);
    const artRect = art && documentRect(art);
    if (artRect?.width && artRect.height) {
      covers.set(id, { id, rect: artRect, clipPath: coverInset(artRect, frame), fixedScroll });
    } else {
      // Back can interrupt an opening glide while the cover is still cropped.
      const clipPath = host.getAnimations?.().length ? getComputedStyle(host).clipPath : undefined;
      covers.set(id, { id, rect: frame, clipPath: clipPath?.startsWith('inset(') ? clipPath : undefined, fixedScroll });
    }
  }
  return covers;
}

// Counter the cell's FLIP so the same cover starts at its own old rectangle.
export function glideCover(container: HTMLElement, before: TileRects, cover: CoverRect | null): void {
  if (!cover || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  // One fixed panel replacing another cross-fades; a glide would leave the new panel's art empty underneath.
  const scope = container.closest('.games-screen') ?? container;
  const exiting = [...scope.querySelectorAll('.game-cell-exiting')];
  if (exiting.some((layer) => getComputedStyle(layer).position === 'fixed')) return;
  const cell = findGameCell(container, cover.id);
  const host =
    cell?.querySelector<HTMLElement>('.game-cover-host') ??
    (cell ? findSpotlight(cell)?.querySelector<HTMLElement>('.game-cover-host') : null) ??
    null;
  const oldCell = before.get(cover.id);
  if (!cell || !host || !oldCell || !host.animate) return;
  // A fixed panel's cover glides from its old place on screen; it does not ride its cell.
  const fixedPanel = hasFixedPanel(cell);
  const nextCell = fixedPanel ? oldCell : documentRect(cell);
  const nextCover = documentRect(host);
  if (!nextCell.width || !nextCell.height || !nextCover.width || !nextCover.height || !oldCell.width || !oldCell.height)
    return;
  // Phone cells move at their final size; only the cover changes size.
  const phoneOpening = cell.classList.contains('is-selected') && window.matchMedia('(max-width: 600px)').matches;
  const sx = phoneOpening ? 1 : oldCell.width / nextCell.width;
  const sy = phoneOpening ? 1 : oldCell.height / nextCell.height;
  const dx = (cover.rect.left - oldCell.left) / sx - (nextCover.left - nextCell.left);
  const dy = (cover.rect.top - oldCell.top) / sy - (nextCover.top - nextCell.top);
  const xScale = cover.rect.width / sx / nextCover.width;
  const yScale = cover.rect.height / sy / nextCover.height;
  const fixedScroll = fixedPanel ? undefined : cover.fixedScroll;
  if (
    !fixedScroll &&
    !cover.clipPath &&
    Math.abs(dx) < 0.01 &&
    Math.abs(dy) < 0.01 &&
    Math.abs(xScale - 1) < 0.0001 &&
    Math.abs(yScale - 1) < 0.0001
  )
    return;
  const options: KeyframeAnimationOptions = { duration: 300, easing: 'cubic-bezier(.22,1,.36,1)' };
  let scrollX = window.scrollX;
  let scrollY = window.scrollY;
  let correctionX = fixedScroll ? (scrollX - fixedScroll.x) / sx : 0;
  let correctionY = fixedScroll ? (scrollY - fixedScroll.y) / sy : 0;
  const endFrame = {
    transformOrigin: 'top left',
    transform: 'none',
    clipPath: cover.clipPath ? 'inset(0)' : undefined,
  };
  const keyframes = () => [
    {
      transformOrigin: 'top left',
      transform: `translate(${dx + correctionX}px, ${dy + correctionY}px) scale(${xScale}, ${yScale})`,
      clipPath: cover.clipPath,
    },
    endFrame,
  ];
  const animation = host.animate(keyframes(), options);
  track(animation);
  const effect = animation?.effect as KeyframeEffect | null | undefined;
  if (fixedScroll && effect?.setKeyframes && animation.finished) {
    // A fixed cover stays on screen while browser Back restores the document's scroll position.
    const onScroll = () => {
      const current = cell.getBoundingClientRect();
      const currentScaleX = current.width / nextCell.width || sx;
      const currentScaleY = current.height / nextCell.height || sy;
      const dxScroll = (window.scrollX - scrollX) / currentScaleX;
      const dyScroll = (window.scrollY - scrollY) / currentScaleY;
      if (!dxScroll && !dyScroll) return;
      correctionX += dxScroll;
      correctionY += dyScroll;
      scrollX = window.scrollX;
      scrollY = window.scrollY;
      effect.setKeyframes(keyframes());
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    void animation.finished.catch(() => undefined).finally(() => window.removeEventListener('scroll', onScroll));
  }
}
