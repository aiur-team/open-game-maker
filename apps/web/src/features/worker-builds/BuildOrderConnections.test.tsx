import { render, waitFor } from '@testing-library/react';
import { useRef } from 'react';
import { expect, it, vi } from 'vitest';
import { parseBuildOrder } from '../../../vendor/aiur-build-order/src/index.js';
import { BuildOrderConnections } from './BuildOrderConnections';

it.each(['horizontal', 'vertical'] as const)(
  'connects published dependencies %s between their cards',
  async (direction) => {
    const parsed = parseBuildOrder({
      contract: 'aiur.build_order',
      contract_version: 1,
      build_order_id: 'roads',
      title: 'Roads',
      generated_at: '2026-12-01T00:00:00Z',
      sources: { pack: { status: 'known' }, tracker: { status: 'known' }, progress: { status: 'unknown' } },
      progress: { status: 'unknown' },
      epics: [],
      features: [],
      lanes: [],
      gates: [],
      waves: [],
      tickets: [
        { id: '1', title: 'First' },
        { id: '2', title: 'Second' },
      ],
      edges: [{ kind: 'depends_on', from: '2', to: '1', state: 'blocking' }],
      critical_path: { status: 'unknown' },
    });
    if (!parsed.ok) throw new Error(parsed.error.message);
    const order = parsed.document;
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const id = this.dataset.ticket ?? this.dataset.buildTicket;
      const left = id === '1' ? 10 : id === '2' ? 210 : 0;
      const top = direction === 'vertical' && id === '2' ? 120 : 20;
      return {
        left,
        right: left + 100,
        top,
        bottom: top + 40,
        width: 100,
        height: 40,
        x: left,
        y: top,
        toJSON: () => ({}),
      } as DOMRect;
    });
    function Map() {
      const ref = useRef<HTMLDivElement>(null);
      return (
        <div ref={ref}>
          {direction === 'vertical' ? (
            <>
              <div data-build-ticket="1">First</div>
              <div data-build-ticket="2">Second</div>
            </>
          ) : (
            <table>
              <tbody>
                <tr data-ticket="1">
                  <td>First</td>
                </tr>
                <tr data-ticket="2">
                  <td>Second</td>
                </tr>
              </tbody>
            </table>
          )}
          <BuildOrderConnections mapRef={ref} order={order} markup="test" direction={direction} />
        </div>
      );
    }
    try {
      const { container } = render(<Map />);
      const edge = 'svg > path[data-state="blocking"]';
      await waitFor(() => expect(container.querySelector(edge)).toBeInTheDocument());
      expect(container.querySelector(edge)?.getAttribute('d')).toBe(
        direction === 'vertical' ? 'M60 40 C100 66.1 220 64.9 260 91' : 'M110 20 C160 20 160 20 210 20',
      );
      if (direction === 'vertical')
        expect(container.querySelector(edge)?.getAttribute('marker-end')).toMatch(/-blocking\)$/);
    } finally {
      rect.mockRestore();
    }
  },
);
