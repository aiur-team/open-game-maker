import type { EditorItem } from '@ogm/contracts/browser';

/** The block of an item without an asset as a picture for its card, drawn as the map draws it: with `side`, from the side. */
export function blockPicture({ color, height }: NonNullable<EditorItem['block']>, side = false): string {
  /* A taller one than this does not fit on the card. */
  const up = Math.min(height, 2.5) * 16;
  const [left, right, top] = [8, 56, 20 + up / 2 - up];
  const wall = (x: number, shade: number) => {
    const points = `${x},${top + 12} 32,${top + 24} 32,${top + 24 + up} ${x},${top + 12 + up}`;
    return `<path d="M${points}z" fill="${color}"/><path d="M${points}z" opacity="${shade}"/>`;
  };
  const sides = height > 0 && !side ? wall(left, 0.4) + wall(right, 0.25) : '';
  const outline = side ? 'M12,12h40v40h-40z' : `M32,${top} ${right},${top + 12} 32,${top + 24} ${left},${top + 12}z`;
  const face = `<path d="${outline}" fill="${color}"/>`;
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${sides}${face}</svg>`)}`;
}
