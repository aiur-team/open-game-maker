import type { CDPSession, Page } from 'playwright';

export type Touch = Pick<CDPSession, 'send'>;
type Point = { x: number; y: number };

/** WebKit has no touch protocol: what lies under the thumb gets the pointer events a finger makes. */
export function webkitTouch(page: Page): Touch {
  const send = (type: string, points: Point[]) =>
    page.evaluate(
      ({ type, point }) => {
        const held = window as unknown as { __qaThumb?: { target: Element; at: { x: number; y: number } } };
        if (type === 'touchStart') {
          const target = document.elementFromPoint(point!.x, point!.y);
          if (!target) return;
          held.__qaThumb = { target, at: point! };
        }
        const thumb = held.__qaThumb;
        if (!thumb) return;
        if (point) thumb.at = point;
        const name = { touchStart: 'pointerdown', touchMove: 'pointermove', touchEnd: 'pointerup' }[type]!;
        const at = { clientX: thumb.at.x, clientY: thumb.at.y, pointerId: 1, pointerType: 'touch', isPrimary: true };
        thumb.target.dispatchEvent(
          new PointerEvent(name, { ...at, bubbles: true, cancelable: true, composed: true, buttons: point ? 1 : 0 }),
        );
        if (type === 'touchEnd') delete held.__qaThumb;
      },
      { type, point: points[0] },
    );
  return {
    send: ((_method: string, params: { type: string; touchPoints: Point[] }) =>
      send(params.type, params.touchPoints)) as Touch['send'],
  };
}
