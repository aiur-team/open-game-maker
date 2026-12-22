import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { DesignDocSchema, type GameManifest } from '@ogm/contracts/browser';

import type { GameFrameController } from './frame';
import { GizmoOverlay } from './GizmoOverlay';
import { createEditorSession } from './session';
import { buildId, entityId } from './session-test-fixtures';

const pose = { position: [10, 10, 0] };
const manifest = {
  dimension: '2d',
  view: 'main',
  presentation: { minLogical: { w: 100, h: 60 } },
  gizmos: { skeleton: ['translate'] },
} as unknown as GameManifest;

afterEach(cleanup);

/** The canvas over a game that refuses every design. `ended` hears of the refusals that nobody takes: they end the game. */
function open(prefab = 'skeleton') {
  const entity = { id: entityId, prefab, level: 'crypt', origin: 'creator', props: { pose } };
  const doc = DesignDocSchema.parse({ schemaVersion: 1, globals: {}, entities: { [entityId]: entity } });
  const session = createEditorSession({
    sessionId: 'session-a',
    leaseToken: 8,
    snapshot: { rev: 4, buildId, doc },
    api: { postTransaction: async () => ({ ok: true, rev: 5 }), getSnapshot: async () => ({ rev: 4, buildId, doc }) },
  });
  session.getState().setSelection([entityId]);
  const ended = vi.fn();
  const frame = {
    applyDesign: vi.fn((_rev, _doc, _patches, refused) => (refused ?? ended)('A rock is in the way', doc)),
    pickAt: vi.fn(async () => [{ kind: 'entity', id: entityId }]),
    select: vi.fn(),
    onPicked: () => vi.fn(),
    onScreen: () => vi.fn(),
  } as unknown as GameFrameController;
  const snap = { version: 1, enabled: false, grid: 1 } as const;
  render(<GizmoOverlay frame={frame} manifest={manifest} session={session} snap={snap} />);
  const canvas = screen.getByLabelText('Editor canvas');
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 60 } as DOMRect);
  return { session, frame, ended, canvas, doc };
}
const at = (clientX: number) => ({ clientX, clientY: 10, pointerId: 4 });

it('goes on with a drag when the game refuses a place on the way', async () => {
  const { session, frame, ended, canvas } = open();
  fireEvent.pointerDown(screen.getByRole('button', { name: 'Move skeleton' }), at(10));
  for (const x of [20, 30]) fireEvent.pointerMove(canvas, at(x));
  expect(frame.applyDesign).toHaveBeenCalledTimes(2);
  expect(ended).not.toHaveBeenCalled();
  fireEvent.pointerUp(canvas, at(30));
  await vi.waitFor(() =>
    expect(session.getState().doc.entities[entityId]?.props.pose).toEqual({ position: [30, 10, 0] }),
  );
});

it('goes on when the game refuses the design a given-up drag or pinch goes back to', async () => {
  const drag = open();
  fireEvent.pointerDown(screen.getByRole('button', { name: 'Move skeleton' }), at(10));
  fireEvent.pointerMove(drag.canvas, at(20));
  fireEvent.pointerCancel(drag.canvas, at(20));
  expect(drag.frame.applyDesign).toHaveBeenLastCalledWith(4, drag.doc, [], expect.any(Function));
  expect(drag.ended).not.toHaveBeenCalled();
  cleanup();

  const pinch = open('scenery:tree');
  const finger = (pointerId: number, clientX: number) => ({ ...at(clientX), pointerId, pointerType: 'touch' });
  fireEvent.pointerDown(pinch.canvas, finger(1, 10));
  await act(async () => {});
  fireEvent.pointerDown(pinch.canvas, finger(2, 20));
  fireEvent.pointerMove(pinch.canvas, finger(2, 30));
  fireEvent.pointerCancel(pinch.canvas, finger(2, 30));
  expect(pinch.frame.applyDesign).toHaveBeenCalledTimes(3);
  expect(pinch.ended).not.toHaveBeenCalled();
});
