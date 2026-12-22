import { MAX_TOUCH_CONTACTS, MAX_TOUCH_ID, type TouchContact } from '@ogm/contracts/input';

export type Area = Readonly<{ left: number; top: number; width: number; height: number }>;

export function forwardTouch(
  contact: TouchContact,
  active: Map<number, TouchContact['position']>,
  receive: (contact: TouchContact) => void,
): void {
  if (
    !Number.isSafeInteger(contact.id) ||
    contact.id < 0 ||
    contact.id > MAX_TOUCH_ID ||
    !Number.isFinite(contact.position.x) ||
    !Number.isFinite(contact.position.y)
  )
    return;
  const position = {
    x: Math.min(1, Math.max(0, contact.position.x)),
    y: Math.min(1, Math.max(0, contact.position.y)),
  };
  if (contact.kind === 'start') {
    if (active.has(contact.id) || active.size >= MAX_TOUCH_CONTACTS) return;
    active.set(contact.id, position);
  } else if (!active.has(contact.id)) return;
  else if (contact.kind === 'move') active.set(contact.id, position);
  else active.delete(contact.id);
  receive({ ...contact, position });
}

/**
 * Desktop WebKit exposes `Touch` and `TouchEvent` but refuses to construct them. The engine reads only plain fields of a
 * touch, so an ordinary event that carries the same lists reaches it unchanged.
 */
function createTouch(view: Window & typeof globalThis, init: TouchInit): Touch {
  try {
    return new view.Touch(init);
  } catch {
    return { ...init } as unknown as Touch;
  }
}

function createTouchEvent(
  view: Window & typeof globalThis,
  type: string,
  lists: { touches: Touch[]; targetTouches: Touch[]; changedTouches: Touch[] },
): Event {
  const init = { bubbles: true, cancelable: true };
  try {
    return new view.TouchEvent(type, { ...init, ...lists });
  } catch {
    return Object.assign(new view.Event(type, init), lists);
  }
}

/** Reconstruct DOM touch lists on the engine canvas, preserving each host contact's identity. */
export function createDomTouchSink(
  target: HTMLElement,
  area: () => Area = () => target.getBoundingClientRect(),
): (contact: TouchContact) => void {
  const active = new Map<number, TouchInit>();
  return (contact) => {
    const view = target.ownerDocument.defaultView;
    if (!view || typeof view.Touch !== 'function' || typeof view.TouchEvent !== 'function') {
      throw new Error('This browser cannot deliver touch contacts to the game.');
    }
    if (
      contact.kind === 'start' ? active.has(contact.id) || active.size >= MAX_TOUCH_CONTACTS : !active.has(contact.id)
    )
      return;
    const bounds = area();
    const clientX = bounds.left + contact.position.x * bounds.width;
    const clientY = bounds.top + contact.position.y * bounds.height;
    const init = { identifier: contact.id, target, clientX, clientY, pageX: clientX, pageY: clientY };
    const touch = createTouch(view, init);
    if (contact.kind === 'start' || contact.kind === 'move') active.set(contact.id, init);
    else active.delete(contact.id);
    // Engines may annotate Touch objects; do not carry those annotations into later events.
    const touches = [...active.entries()].map(([id, value]) => (id === contact.id ? touch : createTouch(view, value)));
    target.dispatchEvent(
      createTouchEvent(view, `touch${contact.kind}`, { touches, targetTouches: touches, changedTouches: [touch] }),
    );
  };
}
