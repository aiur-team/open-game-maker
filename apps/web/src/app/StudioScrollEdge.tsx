import { useLayoutEffect, useRef } from 'react';

import { GlassPinnedNav } from '../components/glass';
import { usePinnedScroll } from './pinned-scroll';

const protectedSelector = 'h1, h2, h3, h4, h5, h6, [role="heading"], [aria-label="Back" i], [aria-label^="Back " i]';

function overlapsEdge(element: Element, boundary: DOMRect, content: Element): boolean {
  const box = element.getBoundingClientRect();
  let left = Math.max(box.left, boundary.left);
  let right = Math.min(box.right, boundary.right);
  let top = Math.max(box.top, boundary.top);
  let bottom = Math.min(box.bottom, boundary.bottom);
  if (left >= right || top >= bottom) return false;
  if (getComputedStyle(element).position === 'fixed') return true;
  for (let parent = element.parentElement; parent && content.contains(parent); parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    if (style.overflowX !== 'visible' || style.overflowY !== 'visible') {
      const clip = parent.getBoundingClientRect();
      if (style.overflowX !== 'visible') {
        left = Math.max(left, clip.left);
        right = Math.min(right, clip.right);
      }
      if (style.overflowY !== 'visible') {
        top = Math.max(top, clip.top);
        bottom = Math.min(bottom, clip.bottom);
      }
      if (left >= right || top >= bottom) return false;
    }
    if (style.position === 'fixed') break;
  }
  return true;
}

/** True while nothing has scrolled under the edge: it only blurs content passing beneath it, never the backdrop. */
function atRest(scrolled: Set<Element>, content: Element, boundary: DOMRect): boolean {
  if (window.scrollY > 0) return false;
  for (const element of scrolled) {
    if (!element.isConnected || !content.contains(element)) scrolled.delete(element);
    else if (element.scrollTop > 0 && element.getBoundingClientRect().top < boundary.bottom) return false;
  }
  return true;
}

export function StudioScrollEdge() {
  const ref = useRef<HTMLElement>(null);
  usePinnedScroll();

  useLayoutEffect(() => {
    const edge = ref.current;
    const content = edge?.parentElement?.querySelector(':scope > main');
    if (!edge || !content) return;

    const protectedElements = new Set<Element>();
    const scrolled = new Set<Element>();
    let observer: IntersectionObserver | undefined;
    let frame = 0;
    let geometry = '';
    const measure = () => {
      frame = 0;
      const boundary = edge.getBoundingClientRect();
      const overlap = [...protectedElements].some((element) => overlapsEdge(element, boundary, content));
      edge.toggleAttribute('data-heading-overlap', overlap);
      edge.toggleAttribute('data-at-rest', atRest(scrolled, content, boundary));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    const onScroll = (event: Event) => {
      if (event.target instanceof Element) scrolled.add(event.target);
      schedule();
    };
    const add = (element: Element) => {
      if (protectedElements.has(element)) return;
      protectedElements.add(element);
      observer?.observe(element);
    };
    const remove = (element: Element) => {
      protectedElements.delete(element);
      observer?.unobserve(element);
    };
    const visit = (node: Node, apply: (element: Element) => void) => {
      if (!(node instanceof Element)) return;
      if (node.matches(protectedSelector)) apply(node);
      node.querySelectorAll(protectedSelector).forEach(apply);
    };
    content.querySelectorAll(protectedSelector).forEach(add);

    const reset = () => {
      const height = edge.getBoundingClientRect().height;
      const next = `${height}:${window.innerHeight}`;
      if (next === geometry) return;
      geometry = next;
      observer?.disconnect();
      observer = undefined;
      if (height && typeof IntersectionObserver !== 'undefined') {
        observer = new IntersectionObserver(schedule, {
          rootMargin: `0px 0px -${Math.max(0, window.innerHeight - height)}px 0px`,
        });
        protectedElements.forEach((element) => observer?.observe(element));
      }
      schedule();
    };
    const mutations = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'attributes') {
          const element = record.target as Element;
          if (element.matches(protectedSelector)) add(element);
          else remove(element);
        } else {
          record.removedNodes.forEach((node) => visit(node, remove));
          record.addedNodes.forEach((node) => visit(node, add));
        }
      }
      schedule();
    });
    mutations.observe(content, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['role', 'aria-label'],
    });
    const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(reset);
    resize?.observe(edge);
    window.addEventListener('resize', reset);
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    reset();
    cancelAnimationFrame(frame);
    measure();
    return () => {
      mutations.disconnect();
      resize?.disconnect();
      observer?.disconnect();
      window.removeEventListener('resize', reset);
      window.removeEventListener('scroll', onScroll, true);
      cancelAnimationFrame(frame);
    };
  }, []);

  return <GlassPinnedNav ref={ref} className="studio-scroll-edge" aria-hidden="true" />;
}
