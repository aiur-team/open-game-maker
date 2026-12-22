import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStore } from 'zustand/vanilla';

import type { DesignDoc, GameManifest, PlacementResult } from '@ogm/contracts/browser';

import type { GameFrameController } from './frame';
import { GizmoOverlay } from './GizmoOverlay';
import type { EditorSessionState } from './session';

const entityId = 'e_01BX5ZZKBKACTAV9WEVGEMMVRZ';
const doc: DesignDoc = {
  schemaVersion: 1,
  globals: {},
  entities: {
    [entityId]: {
      id: entityId,
      prefab: 'skeleton',
      level: 'crypt',
      origin: 'creator',
      props: { pose: { position: [10, 10, 0] } },
    },
  },
};
const manifest = {
  dimension: '2d',
  view: 'main',
  presentation: { minLogical: { w: 100, h: 60 } },
  gizmos: { skeleton: ['translate'] },
} as unknown as GameManifest;

function harness(selection: string[] = []) {
  const placements: Array<(result: PlacementResult) => void> = [];
  const submit = vi.fn().mockResolvedValue(undefined);
  const commitStroke = vi.fn().mockResolvedValue(undefined);
  const session = createStore<EditorSessionState>(
    () =>
      ({
        doc,
        headRev: 4,
        selection,
        tool: 'select',
        readOnly: false,
        submit,
        commitStroke,
        setSelection: vi.fn(),
      }) as unknown as EditorSessionState,
  );
  const frame = {
    applyDesign: vi.fn(),
    pick: vi.fn(),
    pickAt: vi.fn(),
    select: vi.fn(),
    validatePlacement: vi.fn(() => new Promise<PlacementResult>((resolve) => placements.push(resolve))),
    onPicked: vi.fn(() => vi.fn()),
    onScreen: vi.fn(() => vi.fn()),
  } as unknown as GameFrameController;
  return {
    commitStroke,
    frame,
    placement: (result: PlacementResult) => placements.shift()?.(result),
    session,
    submit,
  };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('GizmoOverlay read-only transitions', () => {
  it.each(['release', 'move'] as const)('does not request removal after a read-only touch %s', async (action) => {
    vi.useFakeTimers();
    const test = harness();
    const request = vi.fn();
    test.frame.pickAt = vi.fn().mockResolvedValue([{ id: entityId, kind: 'entity' }]);
    const state = test.session.getState();
    state.readOnly = true;
    state.doc = { ...doc, entities: { [entityId]: { ...doc.entities[entityId]!, prefab: 'scenery:tree' } } };
    render(
      <GizmoOverlay
        frame={test.frame}
        manifest={manifest}
        session={test.session}
        snap={{ version: 1, enabled: false, grid: 1 }}
        onRequestPlacement={vi.fn()}
        onRequestDelete={request}
        allowReadOnlyRequests
      />,
    );
    const canvas = screen.getByLabelText('Editor canvas');
    fireEvent.pointerDown(canvas, { pointerId: 1, pointerType: 'touch', clientX: 20, clientY: 20 });
    await act(async () => {});
    if (action === 'release') fireEvent.pointerUp(canvas, { pointerId: 1, pointerType: 'touch' });
    else fireEvent.pointerMove(canvas, { pointerId: 1, pointerType: 'touch', clientX: 40, clientY: 20 });
    act(() => vi.advanceTimersByTime(650));
    expect(request).not.toHaveBeenCalled();
    expect(test.submit).not.toHaveBeenCalled();
  });

  it('cancels a held drag when editing becomes read-only', () => {
    const test = harness([entityId]);
    const safe = { ...doc, globals: { 'floor.music': { id: 't3:game/track' } } };
    render(
      <GizmoOverlay
        frame={test.frame}
        manifest={manifest}
        session={test.session}
        snap={{ version: 1, enabled: false, grid: 1 }}
      />,
    );
    const canvas = screen.getByLabelText('Editor canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 60 } as DOMRect);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Move skeleton' }), {
      clientX: 10,
      clientY: 10,
      pointerId: 4,
    });
    fireEvent.pointerMove(canvas, { clientX: 20, clientY: 10, pointerId: 4 });
    expect(test.frame.applyDesign).toHaveBeenCalledOnce();

    act(() => test.session.setState({ doc: safe, headRev: 5, readOnly: true }));
    expect(test.frame.applyDesign).toHaveBeenLastCalledWith(5, safe, [], expect.any(Function));
    fireEvent.pointerMove(canvas, { clientX: 30, clientY: 10, pointerId: 4 });
    fireEvent.pointerUp(canvas, { clientX: 30, clientY: 10, pointerId: 4 });
    expect(test.frame.applyDesign).toHaveBeenCalledTimes(2);
    expect(test.commitStroke).not.toHaveBeenCalled();
  });

  it('cancels a held pinch when editing becomes read-only', async () => {
    const test = harness();
    const safe = {
      ...doc,
      entities: { [entityId]: { ...doc.entities[entityId]!, prefab: 'scenery:tree' } },
    };
    test.session.getState().doc = safe;
    test.frame.pickAt = vi.fn().mockResolvedValue([{ kind: 'entity', id: entityId }]);
    render(
      <GizmoOverlay
        frame={test.frame}
        manifest={manifest}
        session={test.session}
        snap={{ version: 1, enabled: false, grid: 1 }}
      />,
    );
    const canvas = screen.getByLabelText('Editor canvas');
    fireEvent.pointerDown(canvas, { pointerId: 1, pointerType: 'touch', clientX: 10, clientY: 10 });
    await act(async () => {});
    fireEvent.pointerDown(canvas, { pointerId: 2, pointerType: 'touch', clientX: 20, clientY: 10 });
    fireEvent.pointerMove(canvas, { pointerId: 2, pointerType: 'touch', clientX: 30, clientY: 10 });
    act(() => test.session.setState({ readOnly: true }));
    expect(test.frame.applyDesign).toHaveBeenLastCalledWith(4, safe, [], expect.any(Function));
    const calls = vi.mocked(test.frame.applyDesign).mock.calls.length;
    fireEvent.pointerMove(canvas, { pointerId: 2, pointerType: 'touch', clientX: 40, clientY: 10 });
    fireEvent.pointerUp(canvas, { pointerId: 2, pointerType: 'touch' });
    expect(test.frame.applyDesign).toHaveBeenCalledTimes(calls);
    expect(test.commitStroke).not.toHaveBeenCalled();
  });

  it('ignores a released drag projection that resolves after editing becomes read-only', async () => {
    const test = harness([entityId]);
    const positions: Array<(position: [number, number, number] | null) => void> = [];
    test.frame.project = vi.fn(
      () => new Promise<[number, number, number] | null>((resolve) => positions.push(resolve)),
    );
    render(
      <GizmoOverlay
        frame={test.frame}
        manifest={{ ...manifest, dimension: '3d', capabilities: ['editor.project'] }}
        session={test.session}
        snap={{ version: 1, enabled: false, grid: 1 }}
      />,
    );
    const canvas = screen.getByLabelText('Editor canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 60 } as DOMRect);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Move skeleton' }), {
      clientX: 10,
      clientY: 10,
      pointerId: 3,
    });
    fireEvent.pointerMove(canvas, { clientX: 30, clientY: 20, pointerId: 3 });
    fireEvent.pointerUp(canvas, { clientX: 30, clientY: 20, pointerId: 3 });
    expect(positions).toHaveLength(2);
    act(() => test.session.setState({ readOnly: true }));
    expect(test.frame.applyDesign).toHaveBeenLastCalledWith(4, doc, [], expect.any(Function));
    await act(async () => {
      positions[0]!([1, 0, 1]);
      positions[1]!([3, 0, 2]);
    });
    expect(test.frame.applyDesign).toHaveBeenCalledOnce();
    expect(test.commitStroke).not.toHaveBeenCalled();
  });

  it('cancels an in-flight placement validation when editing becomes read-only', async () => {
    const test = harness();
    render(
      <GizmoOverlay
        activePrefab="skeleton"
        frame={test.frame}
        manifest={manifest}
        session={test.session}
        snap={{ version: 1, enabled: false, grid: 1 }}
      />,
    );
    const canvas = screen.getByLabelText('Editor canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 60 } as DOMRect);
    fireEvent.pointerDown(canvas, { clientX: 25, clientY: 30, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 25, clientY: 30, pointerId: 1 });
    expect(screen.getByRole('status')).toHaveAttribute('data-state', 'checking');
    act(() => test.session.setState({ readOnly: true }));
    await act(async () => test.placement({ ok: true }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(test.submit).not.toHaveBeenCalled();
  });

  it('ignores a placement projection that resolves after editing becomes read-only', async () => {
    const test = harness();
    let finish!: (position: [number, number, number] | null) => void;
    test.frame.project = vi.fn(() => new Promise<[number, number, number] | null>((resolve) => (finish = resolve)));
    render(
      <GizmoOverlay
        activePrefab="skeleton"
        frame={test.frame}
        manifest={{ ...manifest, dimension: '3d', capabilities: ['editor.project'] }}
        session={test.session}
        snap={{ version: 1, enabled: false, grid: 1 }}
      />,
    );
    const canvas = screen.getByLabelText('Editor canvas');
    fireEvent.pointerDown(canvas, { clientX: 25, clientY: 30, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 25, clientY: 30, pointerId: 1 });
    act(() => test.session.setState({ readOnly: true }));
    await act(async () => finish([2, 0, -1]));
    expect(test.frame.validatePlacement).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(test.submit).not.toHaveBeenCalled();
  });

  it('keeps an explicitly allowed placement request across a read-only transition', () => {
    const test = harness();
    const request = vi.fn();
    render(
      <GizmoOverlay
        activePrefab="t3:fixture/tree"
        frame={test.frame}
        manifest={manifest}
        session={test.session}
        snap={{ version: 1, enabled: false, grid: 1 }}
        onRequestPlacement={request}
        allowReadOnlyRequests
      />,
    );
    const canvas = screen.getByLabelText('Editor canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 100 } as DOMRect);
    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 25, clientY: 50 });
    act(() => test.session.setState({ readOnly: true }));
    fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 25, clientY: 50 });
    expect(request).toHaveBeenCalledWith('t3:fixture/tree', { x: 0.25, y: 0.5 });
    expect(test.submit).not.toHaveBeenCalled();
  });
});
