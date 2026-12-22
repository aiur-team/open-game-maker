import type { DefaultTreeAdapterTypes as Html } from 'parse5';

export const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

// Drawing primitives only: nothing that scripts, animates, embeds HTML or can name another document.
const elements = new Set(
  'svg g defs title desc path circle ellipse rect line polyline polygon text tspan linearGradient radialGradient stop clipPath mask symbol'.split(
    ' ',
  ),
);
const attributes = new Set(
  'xmlns version font-family shape-rendering viewBox preserveAspectRatio width height x y x1 y1 x2 y2 cx cy r rx ry fx fy dx dy d points transform offset gradientUnits gradientTransform spreadMethod clipPathUnits maskUnits fill fill-opacity fill-rule stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray stroke-dashoffset stroke-miterlimit stroke-opacity stop-color stop-opacity opacity clip-path clip-rule mask vector-effect paint-order text-anchor dominant-baseline font-size font-weight focusable id class role'.split(
    ' ',
  ),
);

/** Throw unless an inline SVG element can be shown without loading anything or running code. */
export function checkSvgElement(node: Html.Element, checkStyle: (css: string) => void): void {
  if (!elements.has(node.tagName)) throw new Error('unsupported game document element');
  for (const attr of node.attrs) {
    // `xmlns:xlink` and `xml:space`, which drawing tools export, only declare.
    if (attr.prefix === 'xmlns' || (attr.prefix === 'xml' && attr.name === 'space')) continue;
    if (attr.name === 'style') checkStyle(attr.value);
    const known = attr.name === 'style' || attributes.has(attr.name) || /^(?:aria|data)-[a-z0-9_-]+$/u.test(attr.name);
    // Presentation attributes are CSS: only same-document references, and no escapes that could hide one.
    if (
      !known ||
      attr.name === 'data-ogm-resource' ||
      (attr.name !== 'xmlns' && (attr.value.includes('\\') || /url\((?!\s*['"]?#)/iu.test(attr.value)))
    )
      throw new Error('unsupported game document attribute');
  }
}
