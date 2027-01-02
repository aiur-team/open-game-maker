import { loadSettings } from '../../editor/hud/settings';

/** The player's own setting, and the device's: nothing flies and no list opens by itself. */
export const prefersStill = () =>
  loadSettings().reduceMotion || Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

const SECOND = 1000;
/** From prototypes/ui/task-handoff/prototype.html, treatment A. */
const SHOWN = 0.95 * SECOND;
const FLIGHT = 0.6 * SECOND;
const FOLD = { delay: 0.2 * SECOND, duration: 0.4 * SECOND };
const STILL_ARRIVAL = 0.35 * SECOND;
const STILL_SHOWN = 1.5 * SECOND;

const menuButton = () =>
  [...document.querySelectorAll<HTMLElement>('.studio-menu-button')].find((button) => button.getClientRects().length);

/**
 * Shows the card in the chat, flies a copy of it into the menu button and folds its row. `onArrive` comes once, when it
 * reaches the menu, and `onGone` when nothing of it is left. Where there is nothing to see it arrives at once.
 */
export function handOver(row: HTMLElement, { onArrive, onGone }: { onArrive(): void; onGone(): void }): () => void {
  const card = row.querySelector<HTMLElement>('.ogm-handoff-card');
  /* Folded away, or under a page that covers the editor. */
  const isSeen = card?.getClientRects().length && getComputedStyle(card).visibility !== 'hidden' && !document.hidden;
  if (!card?.animate || !isSeen) {
    onArrive();
    onGone();
    return () => {};
  }
  const timers: number[] = [];
  const after = (ms: number, run: () => void) => timers.push(window.setTimeout(run, ms));
  let copy: HTMLElement | undefined;
  if (prefersStill()) {
    after(STILL_ARRIVAL, onArrive);
    after(STILL_SHOWN, onGone);
  } else {
    row.animate(
      [
        { gridTemplateRows: '0fr', opacity: 0 },
        { gridTemplateRows: '1fr', opacity: 1 },
      ],
      { duration: 350, easing: 'cubic-bezier(.2,.8,.2,1)' },
    );
    after(SHOWN, () => {
      copy = flyCopy(card);
      row.style.opacity = '0';
      row.animate([{ gridTemplateRows: '1fr' }, { gridTemplateRows: '0fr' }], {
        ...FOLD,
        easing: 'cubic-bezier(.2,.8,.2,1)',
        fill: 'forwards',
      });
    });
    after(SHOWN + FLIGHT, () => {
      copy?.remove();
      onArrive();
    });
    after(SHOWN + FOLD.delay + FOLD.duration, onGone);
  }
  return () => {
    timers.forEach((timer) => window.clearTimeout(timer));
    copy?.remove();
  };
}

function flyCopy(card: HTMLElement): HTMLElement | undefined {
  const from = card.getBoundingClientRect();
  const button = menuButton()?.getBoundingClientRect();
  if (!button || !from.width) return undefined;
  const copy = card.cloneNode(true) as HTMLElement;
  copy.classList.add('is-flying');
  copy.setAttribute('aria-hidden', 'true');
  copy.tabIndex = -1;
  /* It leaves the editor's part of the page, which is dark in every theme. */
  copy.dataset.ogmTheme = 'dark';
  Object.assign(copy.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px` });
  document.body.append(copy);
  const dx = button.left + button.width / 2 - (from.left + from.width / 2);
  const dy = button.top + button.height / 2 - (from.top + from.height / 2);
  copy.animate(
    [
      { opacity: 1, transform: 'none' },
      { opacity: 1, transform: `translate(${dx * 0.35}px,${dy * 0.55}px) scale(.62)`, offset: 0.5 },
      { opacity: 0.9, transform: `translate(${dx}px,${dy}px) scale(.1)`, offset: 0.97 },
      { opacity: 0, transform: `translate(${dx}px,${dy}px) scale(.08)` },
    ],
    { duration: FLIGHT, easing: 'cubic-bezier(.45,0,.4,1)', fill: 'forwards' },
  );
  return copy;
}
