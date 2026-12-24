/**
 * What a category card of the test catalogue shows: an icon on the first page, a picture below it. The test puts this
 * function's source into the page, so it may use nothing from outside.
 */
export function cardMedia(id: string, variation: string, cover: string, cover2x: string, fallback: string): string {
  const icon = '<svg width="30" height="30"><path d="M4 4h16v16z"/></svg>';
  const large = variation === 'fallback-cover' && id === 'lowpoly' ? fallback : cover2x;
  const picture = `<img src="${cover}" srcset="${cover} 1x, ${large} 2x" alt="">`;
  if (id === 'visual') return variation === 'no-icon' ? '' : variation === 'root-picture' ? icon + picture : icon;
  return variation === 'no-image' && id === 'lowpoly' ? '' : picture;
}
