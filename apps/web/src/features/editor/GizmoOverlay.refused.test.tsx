import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { DesignDocSchema, type GameManifest } from '@ogm/contracts/browser';

import type { GameFrameController } from './frame';
import { GizmoOverlay } from './GizmoOverlay';
import { createEditorSession } from './session';
import { buildId, entityId } from './session-test-fixtures';

const pose = { position: [10, 10, 0] };
const skeleton = { id: entityId, prefab: 'skeleton', level: 'crypt', origin: 'creator', props: { pose } };
const doc = DesignDocSchema.parse({ schemaVersion: 1, globals: {}, entities: { [entityId]: skeleton } });
const manifest = {
  dimension: '2d',
  view: 'main',
  presentation: { minLogical: { w: 100, h: 60 } },
  gizmos: { skeleton: ['translate'] },
} as unknown as GameManifest;

afterEach(cleanup);

it('goes on with a drag when the game refuses a place on the way', async () => {
  const session = createEditorSession({
    sessionId: 'session-a',
    leaseToken: 8,
    snapshot: { rev: 4, buildId, doc },
    api: { postTransaction: async () => ({ ok: true, rev: 5 }), getSnapshot: async () => ({ rev: 4, buildId, doc }) },
  });
  session.getState().setSelection([entityId]);
  /* The frame ends the game on a refusal that nobody takes. */
  const ended = vi.fn();
  const frame = {
    applyDesign: vi.fn((_rev, _doc, _patches, refused) => (refused ?? ended)('A rock is in the way', doc)),
    select: vi.fn(),
    onPicked: () => vi.fn(),
    onScreen: () => vi.fn(),
  } as unknown as GameFrameController;
  const snap = { version: 1, enabled: false, grid: 1 } as const;
  render(<GizmoOverlay frame={frame} manifest={manifest} session={session} snap={snap} />);
  const canvas = screen.getByLabelText('Editor canvas');
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 60 } as DOMRect);
  const at = (clientX: number) => ({ clientX, clientY: 10, pointerId: 4 });

  fireEvent.pointerDown(screen.getByRole('button', { name: 'Move skeleton' }), at(10));
  for (const x of [20, 30]) fireEvent.pointerMove(canvas, at(x));
  expect(frame.applyDesign).toHaveBeenCalledTimes(2);
  expect(ended).not.toHaveBeenCalled();
  fireEvent.pointerUp(canvas, at(30));
  await vi.waitFor(() =>
    expect(session.getState().doc.entities[entityId]?.props.pose).toEqual({ position: [30, 10, 0] }),
  );
});
