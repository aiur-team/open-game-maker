export interface Point {
  x: number;
  y: number;
}

export interface Circle extends Point {
  radius: number;
}

/** `x` and `y` are its middle. A side of 0 makes it a line: a fence, the edge of a cell. */
export interface Box extends Point {
  width: number;
  height: number;
}

/** What stops a body, each kind optional. */
export interface Solids {
  boxes?: readonly Box[];
  circles?: readonly Circle[];
  /** Whether a whole cell is solid. Cells have a side of 1, and cell (2, 3) has its middle at (2, 3). */
  closed?(x: number, y: number): boolean;
}

const EPSILON = 1e-10;
/** How far aside a body is helped round a corner, in hundredths of a step. */
const AROUND = [20, 40, 80, 160];

/* `Math.hypot` may round differently from browser to browser; `Math.sqrt` may not. */
const length = (x: number, y: number) => Math.sqrt(x * x + y * y);

/** From a point to the side of a box. Negative inside. */
function toBox(x: number, y: number, box: Box): number {
  const dx = Math.abs(x - box.x) - box.width / 2;
  const dy = Math.abs(y - box.y) - box.height / 2;
  return dx > 0 && dy > 0 ? length(dx, dy) : Math.max(dx, dy);
}

/** Whether a body of this radius meets something at a point. What it stood in at `from` only stops it from going deeper. */
function isBlocked(x: number, y: number, radius: number, solids: Solids, from?: Point): boolean {
  const meets = (distance: number, before: () => number) =>
    distance < radius - EPSILON && (!from || distance < before() - EPSILON);
  const meetsBox = (box: Box) => meets(toBox(x, y, box), () => toBox(from!.x, from!.y, box));

  if (solids.boxes?.some(meetsBox)) return true;
  if (
    solids.circles?.some((circle) =>
      meets(
        length(x - circle.x, y - circle.y) - circle.radius,
        () => length(from!.x - circle.x, from!.y - circle.y) - circle.radius,
      ),
    )
  )
    return true;
  if (!solids.closed) return false;
  const reach = radius + 0.5;
  for (let cellY = Math.ceil(y - reach); cellY <= y + reach; cellY += 1)
    for (let cellX = Math.ceil(x - reach); cellX <= x + reach; cellX += 1)
      if (solids.closed(cellX, cellY) && meetsBox({ x: cellX, y: cellY, width: 1, height: 1 })) return true;
  return false;
}

/**
 * Whether a body can stand here. With `from`, the place it comes from, what it stands in there does not count unless it
 * would be deeper in it here.
 */
export const isFree = ({ x, y, radius }: Circle, solids: Solids, from?: Point): boolean =>
  !isBlocked(x, y, radius, solids, from);

/**
 * Moves a body seen from above and answers where it ends: it slides along what stops it, is helped round a corner it
 * only just touches, and walks out of something put on top of it. It stops less than one `step` short of a wall. The
 * same input gives the same place, bit for bit.
 *
 * `step` is the longest way it goes without looking. Default: a quarter of the radius.
 */
export function slide(body: Circle, by: Point, solids: Solids, step = body.radius / 4): Point {
  if (!(step > 0)) throw new RangeError('slide needs a body with a radius');
  const { radius } = body;
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(by.x), Math.abs(by.y)) / step));
  const part = { x: by.x / steps, y: by.y / steps };
  const at: Point = { x: body.x, y: body.y };

  const advance = (axis: 'x' | 'y', other: 'x' | 'y', leads: boolean) => {
    const amount = part[axis];
    if (!amount) return;
    const next = (along: number, aside: number): Point =>
      axis === 'x' ? { x: at.x + along, y: at.y + aside } : { x: at.x + aside, y: at.y + along };
    const isOpen = (to: Point) => !isBlocked(to.x, to.y, radius, solids, at);
    const ahead = next(amount, 0);
    if (isOpen(ahead)) {
      at[axis] = ahead[axis];
      return;
    }
    /* Only the stronger direction may go round a corner, or the two would push against each other and shake. */
    if (!leads) return;
    for (const share of AROUND)
      for (const aside of [(-share * step) / 100, (share * step) / 100]) {
        const round = next(amount, aside);
        if (!isOpen(next(0, aside)) || !isOpen(round)) continue;
        at[axis] = round[axis];
        at[other] = round[other];
        return;
      }
  };
  for (let count = 0; count < steps; count += 1) {
    advance('x', 'y', Math.abs(part.x) >= Math.abs(part.y));
    advance('y', 'x', Math.abs(part.y) > Math.abs(part.x));
  }
  return at;
}
