import { MAX_TOUCH_CONTACTS, MAX_TOUCH_ID, type TouchContact } from '@ogm/contracts/input';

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
export function createDomTouchSink(target: HTMLElement): (contact: TouchContact) => void {
  const active = new Map<number, Touch>();
  return (contact) => {
    const view = target.ownerDocument.defaultView;
    if (!view || typeof view.Touch !== 'function' || typeof view.TouchEvent !== 'function') {
      throw new Error('This browser cannot deliver touch contacts to the game.');
    }
    if (
      contact.kind === 'start' ? active.has(contact.id) || active.size >= MAX_TOUCH_CONTACTS : !active.has(contact.id)
    )
      return;
    const bounds = target.getBoundingClientRect();
    const clientX = bounds.left + contact.position.x * bounds.width;
    const clientY = bounds.top + contact.position.y * bounds.height;
    const touch = new view.Touch({ identifier: contact.id, target, clientX, clientY, pageX: clientX, pageY: clientY });
    if (contact.kind === 'start' || contact.kind === 'move') active.set(contact.id, touch);
    else active.delete(contact.id);
    const touches = [...active.values()];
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
