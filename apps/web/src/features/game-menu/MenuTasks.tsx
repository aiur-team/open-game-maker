import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { GlassHandoffCard } from '../../components/glass';
import { prefersStill } from '../build-chat/handoff/fly';
import { useHandedTasks } from '../build-chat/handoff/handed-tasks';

const SHOWN = 1500;
const SPRING = 'cubic-bezier(.2,.8,.2,1)';
/** The list shows the newest few; all of them are in the menu. */
const MOST = 3;

/** The menu button's count: requests that wait elsewhere, in orange, or else the tasks the chat just started, in blue. */
export function MenuBadge({ requests }: { requests: number }) {
  const count = useHandedTasks(({ tasks }) => tasks.length);
  if (!requests && !count) return null;
  return (
    <span className="studio-menu-badge" data-tasks={!requests || undefined} aria-hidden="true">
      {requests || count}
    </span>
  );
}

const menuButton = () =>
  [...document.querySelectorAll('.studio-menu-button')].find((button) => button.getClientRects().length);

/** A card that reached the menu opens its list for a moment, under the menu button. Less motion: it only says so. */
export function MenuArrivals() {
  const { tasks, arrivals } = useHandedTasks();
  const [answered, setAnswered] = useState(arrivals);
  const [open, setOpen] = useState(false);
  if (answered !== arrivals) {
    setAnswered(arrivals);
    setOpen(!prefersStill());
  }
  const popped = useRef(arrivals);
  useEffect(() => {
    if (popped.current === arrivals) return;
    popped.current = arrivals;
    menuButton()?.animate?.(
      [{ transform: 'scale(1)' }, { transform: 'scale(1.18)', offset: 0.4 }, { transform: 'scale(1)' }],
      { duration: prefersStill() ? 1 : 450, easing: SPRING },
    );
  }, [arrivals]);
  const newest = tasks.at(-1);
  return (
    <>
      <span className="sr" role="status">
        {newest ? `${newest.title} is in the menu’s tasks` : ''}
      </span>
      {open && newest && createPortal(<ArrivalList key={arrivals} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

function ArrivalList({ onClose }: { onClose(): void }) {
  const tasks = useHandedTasks((state) => state.tasks).slice(-MOST);
  const list = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const panel = list.current!;
    const box = menuButton()?.getBoundingClientRect();
    if (!box) return close.current();
    const narrow = innerWidth < 600;
    Object.assign(panel.style, {
      top: `${box.bottom + 12}px`,
      right: `${narrow ? 16 : innerWidth - box.right}px`,
      width: `${narrow ? innerWidth - 32 : 340}px`,
    });
    const away = { opacity: 0, transform: 'scale(.3)' };
    const here = { opacity: 1, transform: 'scale(1)' };
    panel.animate?.([away, here], { delay: 100, duration: 300, easing: SPRING, fill: 'both' });
    const row = panel.lastElementChild;
    row?.animate?.(
      [
        { gridTemplateRows: '0fr', opacity: 0 },
        { gridTemplateRows: '1fr', opacity: 1 },
      ],
      { delay: 250, duration: 350, easing: SPRING, fill: 'both' },
    );
    const leave = setTimeout(
      () => panel.animate?.([here, away], { duration: 250, easing: SPRING, fill: 'forwards' }),
      SHOWN,
    );
    const gone = setTimeout(() => close.current(), SHOWN + 250);
    return () => {
      clearTimeout(leave);
      clearTimeout(gone);
    };
  }, []);
  return (
    <div ref={list} className="ogm-handoff-card-menu ogm-glass-pane ogm-strong" data-ogm-theme="dark">
      {tasks.map((task) => (
        <div key={task.id} className="ogm-handoff-card-row">
          <div>
            <GlassHandoffCard {...task} onOpen={task.open} />
          </div>
        </div>
      ))}
    </div>
  );
}
