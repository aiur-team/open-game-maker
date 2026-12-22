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
    const touch = new view.Touch(init);
    if (contact.kind === 'start' || contact.kind === 'move') active.set(contact.id, init);
    else active.delete(contact.id);
    // Engines may annotate Touch objects; do not carry those annotations into later events.
    const touches = [...active.entries()].map(([id, value]) => (id === contact.id ? touch : new view.Touch(value)));
    target.dispatchEvent(
      new view.TouchEvent(`touch${contact.kind}`, {
        bubbles: true,
        cancelable: true,
        touches,
        targetTouches: touches,
        changedTouches: [touch],
      }),
    );
  };
}
