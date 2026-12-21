const PAD = 24;
const SVG_NS = 'http://www.w3.org/2000/svg';
const SCROLL_MARK = 'data-ogm-point-scroll';

type Scroll = { left: number; top: number };
type NestedScroll = Scroll & { element: HTMLElement };

function visibleContents(root: HTMLElement, crop: DOMRect): Set<Element> {
  const included = new Set<Element>([root]);
  const visit = (container: HTMLElement | ShadowRoot) => {
    for (const node of container.querySelectorAll('*')) {
      const box = node.getBoundingClientRect();
      if (box.right > crop.left && box.left < crop.right && box.bottom > crop.top && box.top < crop.bottom) {
        for (let parent: Element | null = node; parent && !included.has(parent);) {
          included.add(parent);
          const tree = parent.getRootNode();
          parent = parent.parentElement ?? (tree instanceof ShadowRoot ? tree.host : null);
        }
      }
      if (node.shadowRoot) visit(node.shadowRoot);
    }
  };
  visit(root);
  return included;
}

function moveChildren(scroller: HTMLElement, { left, top }: Scroll) {
  // The rasterizer rebuilds the DOM with each scroll offset at zero. Keep the
  // original layout and clip, but shift the scroller's content before drawing.
  scroller.style.overflow = 'hidden';
  for (const child of Array.from(scroller.childNodes)) {
    let content: HTMLElement | SVGElement;
    if (child instanceof HTMLElement || child instanceof SVGElement) {
      content = child;
    } else if (child instanceof Text && child.data.trim()) {
      content = scroller.ownerDocument.createElementNS('http://www.w3.org/1999/xhtml', 'span') as HTMLElement;
      child.replaceWith(content);
      content.append(child);
    } else {
      continue;
    }
    if (content.style.position === 'fixed') continue;
    const transform = content.style.transform;
    content.style.transform = `translate(${-left}px, ${-top}px)${transform && transform !== 'none' ? ` ${transform}` : ''}`;
  }
}

function viewportImage(svgUrl: string, scroll: Scroll, nestedScroll: Scroll[]): HTMLImageElement {
  // html-to-image already inlines the app's styles, fonts and images. Update its
  // detached snapshot so the user never sees the page move during capture.
  const source = decodeURIComponent(svgUrl.slice(svgUrl.indexOf(',') + 1));
  const snapshot = new DOMParser().parseFromString(source, 'image/svg+xml');
  const svg = snapshot.documentElement;
  if (svg.namespaceURI !== SVG_NS) throw new Error('Invalid point capture');
  const frame = svg.firstElementChild!;
  const page = frame.firstElementChild as HTMLElement;
  if (scroll.left || scroll.top) {
    page.style.position = 'relative';
    page.style.setProperty('left', `${-scroll.left}px`, 'important');
    page.style.setProperty('top', `${-scroll.top}px`, 'important');
  }
  for (const scroller of svg.querySelectorAll<HTMLElement>(`[${SCROLL_MARK}]`)) {
    const offset = nestedScroll[Number(scroller.getAttribute(SCROLL_MARK))];
    if (offset) moveChildren(scroller, offset);
    scroller.removeAttribute(SCROLL_MARK);
  }
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`;
  return image;
}

/** Best-effort screenshot of the viewport around the selected element. */
export async function cropAround(
  element: Element,
  overlay: Element | null,
  signal: AbortSignal,
): Promise<Blob | undefined> {
  const nestedScroll: NestedScroll[] = [];
  let marksCleared = false;
  const unmark = () => {
    if (marksCleared) return;
    marksCleared = true;
    for (const { element: node } of nestedScroll) node.removeAttribute(SCROLL_MARK);
  };
  signal.addEventListener('abort', unmark, { once: true });
  try {
    const { toSvg } = await import('html-to-image');
    signal.throwIfAborted();
    const width = document.documentElement.clientWidth;
    const height = document.documentElement.clientHeight;
    const selection = element.getBoundingClientRect();
    if (!element.isConnected || selection.width <= 0 || selection.height <= 0) return undefined;
    const x = Math.max(0, Math.floor(selection.left - PAD));
    const y = Math.max(0, Math.floor(selection.top - PAD));
    const rect = new DOMRect(
      x,
      y,
      Math.min(width, Math.ceil(selection.right + PAD)) - x,
      Math.min(height, Math.ceil(selection.bottom + PAD)) - y,
    );
    if (rect.width <= 0 || rect.height <= 0) return undefined;
    const scroll = { left: window.scrollX, top: window.scrollY };
    const body = document.body;
    const included = visibleContents(body, rect);
    const bodyStyle = getComputedStyle(body);
    const source = await toSvg(document.body, {
      width,
      height,
      style: { width: bodyStyle.width, height: bodyStyle.height },
      // The library's remote font scan can write fetched rules into the live
      // page and delay the comment. Use the captured font stacks as they stand.
      skipFonts: true,
      fetchRequestInit: { signal },
      filter: (node) => {
        if (signal.aborted || node === overlay || node instanceof HTMLIFrameElement) return false;
        // Keep the offscreen box in flow, with the computed dimensions that
        // html-to-image copies, while leaving its invisible contents out.
        if (node.parentElement && !included.has(node.parentElement)) return false;
        if (node instanceof HTMLElement && (node.scrollLeft || node.scrollTop)) {
          node.setAttribute(SCROLL_MARK, String(nestedScroll.length));
          nestedScroll.push({ element: node, left: node.scrollLeft, top: node.scrollTop });
        }
        return true;
      },
    });
    signal.throwIfAborted();
    unmark();
    // The DOM can move while the rasterizer clones it and embeds its images.
    const current = element.getBoundingClientRect();
    if (
      !element.isConnected ||
      current.left !== selection.left ||
      current.top !== selection.top ||
      current.width !== selection.width ||
      current.height !== selection.height ||
      width !== document.documentElement.clientWidth ||
      height !== document.documentElement.clientHeight ||
      scroll.left !== window.scrollX ||
      scroll.top !== window.scrollY ||
      nestedScroll.some(({ element: node, left, top }) => left !== node.scrollLeft || top !== node.scrollTop)
    )
      return undefined;
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    const image = viewportImage(source, scroll, nestedScroll);
    await image.decode();
    signal.throwIfAborted();
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(rect.width * scale);
    canvas.height = Math.round(rect.height * scale);
    // This short-lived canvas is read back immediately for the screenshot.
    // Prefer CPU rasterization to avoid a costly GPU readback of the SVG.
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return undefined;
    // WebKit misplaces positioned SVG foreignObject descendants if its viewBox
    // is cropped or scaled. Render the viewport at its original bounds first.
    context.drawImage(image, rect.x, rect.y, rect.width, rect.height, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob | undefined>((resolve) =>
      canvas.toBlob((blob) => resolve(blob?.size ? blob : undefined), 'image/webp', 0.9),
    );
  } catch {
    return undefined;
  } finally {
    signal.removeEventListener('abort', unmark);
    unmark();
  }
}
