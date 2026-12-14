import { useEffect, useId, useState, type RefObject } from 'react';
import type { BuildOrderDocument } from '../../../vendor/aiur-build-order/src/index.js';

type Line = { key: string; path: string; state: string };

/** Connect published dependencies between the renderer's own ticket cards. */
export function BuildOrderConnections({
  mapRef,
  order,
  markup,
  direction = 'horizontal',
}: {
  mapRef: RefObject<HTMLDivElement | null>;
  order: BuildOrderDocument;
  markup?: string;
  direction?: 'horizontal' | 'vertical';
}) {
  const [lines, setLines] = useState<Line[]>([]);
  const marker = useId();
  useEffect(() => {
    const root = mapRef.current;
    if (!root) return;
    const selector = direction === 'vertical' ? '[data-build-ticket]' : 'tr[data-ticket]';
    const update = () => {
      const bounds = root.getBoundingClientRect();
      const cards = new Map(
        [...root.querySelectorAll<HTMLElement>(selector)].map((card) => [
          card.dataset.buildTicket ?? card.dataset.ticket,
          card.getBoundingClientRect(),
        ]),
      );
      setLines(
        order.edges.flatMap((edge, index) => {
          if (edge.kind !== 'depends_on') return [];
          const source = cards.get(edge.to);
          const target = cards.get(edge.from);
          if (!source || !target || !source.width || !target.width) return [];
          const vertical = direction === 'vertical';
          const x1 = (vertical ? source.left + source.width / 2 : source.right) - bounds.left;
          const y1 = (vertical ? source.bottom : source.top + source.height / 2) - bounds.top;
          const x2 = (vertical ? target.left + target.width / 2 : target.left) - bounds.left;
          const y2 = (vertical ? target.top : target.top + target.height / 2) - bounds.top;
          const midX = (x1 + x2) / 2;
          const midY = (y1 + y2) / 2;
          return [
            {
              key: `${index}-${edge.from}-${edge.to}`,
              path: vertical
                ? `M${x1} ${y1} C${x1} ${midY} ${x2} ${midY} ${x2} ${y2}`
                : `M${x1} ${y1} C${midX} ${y1} ${midX} ${y2} ${x2} ${y2}`,
              state: edge.state ?? 'unknown',
            },
          ];
        }),
      );
    };
    update();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(root);
    root.querySelectorAll<HTMLElement>(selector).forEach((card) => observer?.observe(card));
    root.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      observer?.disconnect();
      root.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [direction, mapRef, markup, order]);
  return (
    <svg className="build-order-connections" data-direction={direction} aria-hidden="true">
      {direction === 'vertical' && (
        <defs>
          {['cleared', 'blocking', 'terminal_unsatisfied', 'unknown'].map((state) => (
            <marker
              key={state}
              id={`${marker}-${state}`}
              viewBox="0 0 8 8"
              refX="8"
              refY="4"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M0 0 L8 4 L0 8 Z" data-state={state} />
            </marker>
          ))}
        </defs>
      )}
      {lines.map((line) => (
        <path
          key={line.key}
          d={line.path}
          data-state={line.state}
          markerEnd={direction === 'vertical' ? `url(#${marker}-${line.state})` : undefined}
        />
      ))}
    </svg>
  );
}
