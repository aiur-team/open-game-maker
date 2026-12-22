/* The leading and second light of each gradient in glass-work-card-gradients.css, where `warm` and `cool` are both `sun`:
   beside a progress bar they can be the same colour. */
const LIGHTS = [
  ['plum', 'sun'],
  ['rose', 'pink'],
  ['sun', 'plum'],
  ['pink', 'violet'],
  ['violet', 'rose'],
  ['sun', 'pink'],
  ['plum', 'sun'],
  ['rose', 'sun'],
  ['sun', 'violet'],
  ['pink', 'sun'],
  ['violet', 'pink'],
  ['sun', 'rose'],
] as const;

/** Which gradient a ticket, task or game without a picture gets: fixed by its id. */
export function placeholderGradient(id: string) {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) hash = (hash * 31 + id.charCodeAt(index)) % 997;
  return hash % LIGHTS.length;
}

/**
 * Which rows of a list turn their gradient round, so that no two neighbours are led by the same colour. A turned row keeps
 * its own two colours; the second one leads. Pass the rows' ids in order, with `undefined` for a row that has a picture.
 */
export function placeholderTurns(ids: (string | undefined)[]) {
  let above: string | undefined;
  return ids.map((id) => {
    if (id === undefined) {
      above = undefined;
      return false;
    }
    const [lead, second] = LIGHTS[placeholderGradient(id)]!;
    const turned = lead === above;
    above = turned ? second : lead;
    return turned;
  });
}
