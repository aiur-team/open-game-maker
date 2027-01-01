/** How long a finger's last touch of a button still claims its spot. */
export const TAP_GUARD_MS = 500;

/**
 * A player tapping a button keeps tapping its spot for a moment after the game changes its set. When another action
 * has taken that spot, such a tap was meant for the old button: it presses nothing (5 of 5 rounds at 0.3 s, #4927).
 * Only an action that is no longer on screen counts, and only on the same screen size: a redraw or a turn moves buttons
 * without replacing any.
 */
export function guardReplacedTaps(layer: HTMLElement, now: () => number = () => performance.now()): () => void {
  let recent: { action: string; box: DOMRect; at: number; screen: string }[] = [];
  const screen = () => `${innerWidth}x${innerHeight}`;
  const shown = (action: string) =>
    [...layer.querySelectorAll<HTMLElement>('[data-action]')].some(
      (button) => button.dataset.action === action && button.checkVisibility?.() !== false,
    );
  const buttonOf = (event: Event) => (event.target as Element | null)?.closest?.<HTMLElement>('[data-action]');
  const note = (event: Event) => {
    const button = buttonOf(event);
    const action = button?.dataset.action;
    if (!button || !action) return;
    const box = button.getBoundingClientRect();
    /* A button that is not laid out cannot be under a finger. */
    if (box.width > 0 && box.height > 0)
      recent = [...recent.filter((touch) => touch.action !== action), { action, box, at: now(), screen: screen() }];
  };
  const onDown = (event: PointerEvent) => {
    const action = buttonOf(event)?.dataset.action;
    if (!action) return;
    const at = now();
    recent = recent.filter((touch) => at - touch.at <= TAP_GUARD_MS);
    const { clientX: x, clientY: y } = event;
    const replaced = recent.some(
      ({ action: former, box, screen: seen }) =>
        former !== action &&
        seen === screen() &&
        !shown(former) &&
        x >= box.left &&
        x <= box.right &&
        y >= box.top &&
        y <= box.bottom,
    );
    if (!replaced) return note(event);
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  layer.addEventListener('pointerdown', onDown, { capture: true });
  layer.addEventListener('pointerup', note, { capture: true });
  return () => {
    layer.removeEventListener('pointerdown', onDown, { capture: true });
    layer.removeEventListener('pointerup', note, { capture: true });
  };
}
