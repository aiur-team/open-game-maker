import { useLayoutEffect, useRef } from 'react';

import { GlassPinnedNav } from '../components/glass';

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

export function StudioScrollEdge() {
  const ref = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const edge = ref.current;
    const content = edge?.parentElement?.querySelector(':scope > main');
    if (!edge || !content) return;

    const protectedElements = new Set<Element>();
    const canMeasure = typeof IntersectionObserver !== 'undefined' && typeof ResizeObserver !== 'undefined';
    let observer: IntersectionObserver | undefined;
    let frame = 0;
    let geometry = '';
    const measure = () => {
      frame = 0;
      const boundary = edge.getBoundingClientRect();
      const overlap = [...protectedElements].some((element) => overlapsEdge(element, boundary, content));
      edge.toggleAttribute('data-heading-overlap', overlap);
    };
    const schedule = () => {
      if (!canMeasure) edge.toggleAttribute('data-heading-overlap', protectedElements.size > 0);
      else if (!frame) frame = requestAnimationFrame(measure);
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
      if (height && canMeasure) {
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
    window.addEventListener('scroll', schedule, { capture: true, passive: true });
    reset();
    if (canMeasure) {
      cancelAnimationFrame(frame);
      measure();
    }
    return () => {
      mutations.disconnect();
      resize?.disconnect();
      observer?.disconnect();
      window.removeEventListener('resize', reset);
      window.removeEventListener('scroll', schedule, true);
      cancelAnimationFrame(frame);
    };
  }, []);

  return <GlassPinnedNav ref={ref} className="studio-scroll-edge" aria-hidden="true" />;
}
