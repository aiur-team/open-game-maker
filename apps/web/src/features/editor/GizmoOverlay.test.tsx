import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStore } from 'zustand/vanilla';

import type { DesignDoc, GameManifest, PlacementResult, TargetRef } from '@ogm/contracts/browser';

import type { GameFrameController } from './frame';
import { GizmoOverlay } from './GizmoOverlay';
import { Palette } from './Palette';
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
  let picked: ((targets: TargetRef[]) => void) | undefined;
  const placements: Array<(result: PlacementResult) => void> = [];
  const submit = vi.fn().mockResolvedValue(undefined);
  const commitStroke = vi.fn().mockResolvedValue(undefined);
  const setSelection = vi.fn();
  const state = {
    doc,
    headRev: 4,
    selection,
    tool: 'select',
    readOnly: false,
    submit,
    commitStroke,
    setSelection,
  } as unknown as EditorSessionState;
  const session = createStore<EditorSessionState>(() => state);
  const frame = {
    applyDesign: vi.fn(),
    pick: vi.fn(),
    pickAt: vi.fn(),
    select: vi.fn(),
    validatePlacement: vi.fn(() => new Promise<PlacementResult>((resolve) => placements.push(resolve))),
    onPicked: vi.fn((callback) => {
      picked = callback;
      return vi.fn();
    }),
    onScreen: vi.fn(() => vi.fn()),
  } as unknown as GameFrameController;
  return {
    commitStroke,
    frame,
    placement: (result: PlacementResult) => placements.shift()?.(result),
    picked: (targets: TargetRef[]) => picked?.(targets),
    session,
    setSelection,
    submit,
  };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('GizmoOverlay', () => {
  it('requests a transform in a read-only no-build session', () => {
    const test = harness([entityId]);
    test.session.getState().readOnly = true;
    const request = vi.fn();
    render(
      <GizmoOverlay
        frame={test.frame}
        manifest={manifest}
        session={test.session}
        snap={{ version: 1, enabled: false, grid: 1 }}
        onRequestPlacement={vi.fn()}
        onRequestTransform={request}
        allowReadOnlyRequests
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Move skeleton forward' }));
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ id: entityId }), 'translate', { direction: 1 });
    expect(test.submit).not.toHaveBeenCalled();
  });
  it('does not send a request when a placement is cancelled or interrupted by another pointer', () => {
    const test = harness();
    const request = vi.fn();
    render(
      <GizmoOverlay
        activePrefab="t3:fixture/tree"
        frame={test.frame}
        manifest={manifest}
        session={test.session}
        snap={{ version: 1, enabled: true, grid: 1 }}
        onRequestPlacement={request}
      />,
    );
    const canvas = screen.getByLabelText('Editor canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 100 } as DOMRect);
    fireEvent.pointerDown(canvas, { pointerId: 1 });
    fireEvent.pointerCancel(canvas, { pointerId: 1 });
    fireEvent.pointerUp(canvas, { pointerId: 1 });
    fireEvent.pointerDown(canvas, { pointerId: 2 });
    fireEvent.pointerDown(canvas, { pointerId: 3 });
    fireEvent.pointerUp(canvas, { pointerId: 2 });
    fireEvent.pointerUp(canvas, { pointerId: 3 });
    expect(request).not.toHaveBeenCalled();
    fireEvent.pointerDown(canvas, { pointerId: 4, clientX: 50, clientY: 50 });
    fireEvent.pointerUp(canvas, { pointerId: 4, clientX: 50, clientY: 50 });
    expect(request).toHaveBeenCalledOnce();
  });
  it('routes a fallback placement to an agent request without changing the live design', () => {
    const test = harness();
    const request = vi.fn();
    render(
      <GizmoOverlay
        activePrefab="t3:fixture/tree"
        frame={test.frame}
        manifest={manifest}
        session={test.session}
        snap={{ version: 1, enabled: true, grid: 1 }}
        onRequestPlacement={request}
      />,
    );
    const canvas = screen.getByLabelText('Editor canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 10, top: 20, width: 100, height: 80 } as DOMRect);
    fireEvent.pointerDown(canvas, { clientX: 35, clientY: 60, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 35, clientY: 60, pointerId: 1 });
    expect(request).toHaveBeenCalledWith('t3:fixture/tree', { x: 0.25, y: 0.5 });
    expect(test.frame.validatePlacement).not.toHaveBeenCalled();
    expect(test.submit).not.toHaveBeenCalled();
  });
  it('paints a projected terrain band as one undoable change', async () => {
    const test = harness();
    test.session.getState().doc = { ...doc, globals: { 'scenery.settings': { terrain: [] } } };
    test.frame.project = vi.fn().mockResolvedValueOnce([2, 0, 1]).mockResolvedValueOnce([4, 0, 2]);
    render(
      <GizmoOverlay
        activePrefab="scenery-band:water"
        frame={test.frame}
        manifest={{ ...manifest, dimension: '3d', capabilities: ['editor.project'] }}
        session={test.session}
        snap={{ version: 1, enabled: false, grid: 1 }}
      />,
    );
    const canvas = screen.getByLabelText('Editor canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 60 } as DOMRect);
    fireEvent.pointerDown(canvas, { pointerId: 1, pointerType: 'touch', clientX: 10, clientY: 10 });
    fireEvent.pointerUp(canvas, { pointerId: 1, pointerType: 'touch', clientX: 40, clientY: 30 });
    await act(async () => {});
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 50, clientY: 40 });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(test.submit).toHaveBeenCalledWith(
      expect.objectContaining({
        commands: [
          expect.objectContaining({
            op: 'set',
            control: 'scenery.terrain',
            value: [
              expect.objectContaining({
                kind: 'water',
                points: [
                  [2, 0, 1],
                  [4, 0, 2],
                ],
              }),
            ],
          }),
        ],
      }),
    );
  });

  it('does not paint a terrain stroke cancelled before projection completes', async () => {
    const test = harness();
    test.session.getState().doc = { ...doc, globals: { 'scenery.settings': { terrain: [] } } };
    const finishes: Array<(value: [number, number, number] | null) => void> = [];
    test.frame.project = vi.fn(
      () =>
        new Promise<[number, number, number] | null>((resolve) => {
          finishes.push(resolve);
        }),
    );
    render(
      <GizmoOverlay
        activePrefab="scenery-band:path"
        frame={test.frame}
        manifest={{ ...manifest, dimension: '3d', capabilities: ['editor.project'] }}
        session={test.session}
        snap={{ version: 1, enabled: false, grid: 1 }}
      />,
    );
    const canvas = screen.getByLabelText('Editor canvas');
    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 40, clientY: 30 });
    expect(test.frame.project).toHaveBeenCalledTimes(2);
    fireEvent.pointerCancel(canvas, { pointerId: 1 });
    await act(async () => {
      finishes[0]?.([2, 0, 1]);
      finishes[1]?.([4, 0, 1]);
    });
    expect(test.submit).not.toHaveBeenCalled();
  });

  it('retains consecutive strokes when their projections finish out of order', async () => {
    const test = harness();
    const pendingEdit = createRef<() => boolean>();
    const state = test.session.getState();
    state.doc = { ...doc, globals: { 'scenery.terrain': [] } };
    const finishes: Array<(value: [number, number, number]) => void> = [];
    test.frame.project = vi.fn(() => new Promise<[number, number, number]>((resolve) => finishes.push(resolve)));
    test.submit.mockImplementation(async (intent) => {
      state.doc = { ...state.doc, globals: { ...state.doc.globals, 'scenery.terrain': intent.commands[0].value } };
    });
    render(
      <GizmoOverlay
        activePrefab="scenery-band:path"
        frame={test.frame}
        manifest={{ ...manifest, dimension: '3d', capabilities: ['editor.project'] }}
        session={test.session}
        snap={{ version: 1, enabled: false, grid: 1 }}
        pendingEditRef={pendingEdit}
      />,
    );
    const canvas = screen.getByLabelText('Editor canvas');
    expect(pendingEdit.current?.()).toBe(false);
    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 10, clientY: 10 });
    expect(pendingEdit.current?.()).toBe(true);
    fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 40, clientY: 30 });
    fireEvent.pointerDown(canvas, { pointerId: 2, clientX: 10, clientY: 10 });
    fireEvent.pointerUp(canvas, { pointerId: 2, clientX: 40, clientY: 30 });
    await act(async () => {
      finishes[2]?.([5, 0, 1]);
      finishes[3]?.([6, 0, 1]);
    });
    expect(pendingEdit.current?.()).toBe(true);
    await act(async () => {
      finishes[0]?.([1, 0, 1]);
      finishes[1]?.([2, 0, 1]);
    });
    expect(pendingEdit.current?.()).toBe(false);
    expect(test.submit).toHaveBeenCalledTimes(2);
    expect(state.doc.globals['scenery.terrain']).toHaveLength(2);
  });

  it('does not submit queued strokes after the overlay is removed', async () => {
    const test = harness();
    test.session.getState().doc = { ...doc, globals: { 'scenery.terrain': [] } };
    const finishes: Array<(value: [number, number, number]) => void> = [];
    test.frame.project = vi.fn(() => new Promise<[number, number, number]>((resolve) => finishes.push(resolve)));
    const view = render(
      <GizmoOverlay
        activePrefab="scenery-band:path"
        frame={test.frame}
        manifest={{ ...manifest, dimension: '3d', capabilities: ['editor.project'] }}
        session={test.session}
        snap={{ version: 1, enabled: false, grid: 1 }}
      />,
    );
    const canvas = screen.getByLabelText('Editor canvas');
    for (const pointerId of [1, 2]) {
      fireEvent.pointerDown(canvas, { pointerId, clientX: 10, clientY: 10 });
      fireEvent.pointerUp(canvas, { pointerId, clientX: 40, clientY: 30 });
    }
    view.unmount();
    await act(async () => finishes.forEach((finish, index) => finish([index, 0, 1])));
    expect(test.submit).not.toHaveBeenCalled();
  });

  it('keeps a completed stroke when the brush changes during projection', async () => {
    const test = harness();
    test.session.getState().doc = { ...doc, globals: { 'scenery.terrain': [] } };
    const finishes: Array<(value: [number, number, number]) => void> = [];
    test.frame.project = vi.fn(() => new Promise<[number, number, number]>((resolve) => finishes.push(resolve)));
    const props = {
      frame: test.frame,
      manifest: { ...manifest, dimension: '3d' as const, capabilities: ['editor.project'] },
      session: test.session,
      snap: { version: 1 as const, enabled: false, grid: 1 },
    };
    const view = render(<GizmoOverlay {...props} activePrefab="scenery-band:path" />);
    const canvas = screen.getByLabelText('Editor canvas');
    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 40, clientY: 30 });
    view.rerender(<GizmoOverlay {...props} activePrefab="scenery-band:water" />);
    await act(async () => finishes.forEach((finish, index) => finish([index, 0, 1])));
    expect(test.submit).toHaveBeenCalledOnce();
  });
  it('preserves a drawn terrain path in a request-only edit', () => {
    const test = harness();
    test.session.getState().readOnly = true;
    const request = vi.fn();
    const pendingEdit = createRef<() => boolean>();
    render(
      <GizmoOverlay
        activePrefab="scenery-band:path"
        frame={test.frame}
        manifest={manifest}
        session={test.session}
        snap={{ version: 1, enabled: false, grid: 1 }}
        onRequestPlacement={request}
        pendingEditRef={pendingEdit}
        allowReadOnlyRequests
      />,
    );
    const canvas = screen.getByLabelText('Editor canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 100 } as DOMRect);
    expect(pendingEdit.current?.()).toBe(false);
    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 10, clientY: 20 });
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 40, clientY: 50 });
    expect(pendingEdit.current?.()).toBe(true);
    fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 80, clientY: 90 });
    expect(pendingEdit.current?.()).toBe(false);
    expect(request).toHaveBeenCalledWith('scenery-band:path', { x: 0.8, y: 0.9 }, [
      { x: 0.1, y: 0.2 },
      { x: 0.4, y: 0.5 },
      { x: 0.8, y: 0.9 },
    ]);
    expect(test.submit).not.toHaveBeenCalled();
  });

  it('long-presses a picked scenery item to remove it', async () => {
    vi.useFakeTimers();
    const test = harness();
    test.frame.pickAt = vi.fn().mockResolvedValue([{ id: entityId, kind: 'entity' }]);
    const state = test.session.getState();
    state.doc = { ...doc, entities: { [entityId]: { ...doc.entities[entityId]!, prefab: 'scenery:tree' } } };
    render(
      <GizmoOverlay
        frame={test.frame}
        manifest={manifest}
        session={test.session}
        snap={{ version: 1, enabled: false, grid: 1 }}
      />,
    );
    const canvas = screen.getByLabelText('Editor canvas');
    fireEvent.pointerDown(canvas, { pointerId: 1, pointerType: 'touch', clientX: 20, clientY: 20 });
    await act(async () => {});
    act(() => vi.advanceTimersByTime(650));
    expect(test.submit).toHaveBeenCalledWith(
      expect.objectContaining({ patches: [expect.objectContaining({ op: 'remove', path: ['entities', entityId] })] }),
    );
  });
  it('requests removal on a long press in a no-build session', async () => {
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
    act(() => vi.advanceTimersByTime(650));
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ id: entityId }));
    expect(test.submit).not.toHaveBeenCalled();
  });

  it('does not delete when a touch moves or a late pick arrives after release', async () => {
    vi.useFakeTimers();
    const test = harness();
    let resolve!: (targets: TargetRef[]) => void;
    test.frame.pickAt = vi.fn(
      () =>
        new Promise<TargetRef[]>((done) => {
          resolve = done;
        }),
    );
    test.session.getState().doc = {
      ...doc,
      entities: { [entityId]: { ...doc.entities[entityId]!, prefab: 'scenery:tree' } },
    };
    render(
      <GizmoOverlay
        frame={test.frame}
        manifest={manifest}
        session={test.session}
        snap={{ version: 1, enabled: false, grid: 1 }}
      />,
    );
    const canvas = screen.getByLabelText('Editor canvas');
    fireEvent.pointerDown(canvas, { pointerId: 1, pointerType: 'touch', clientX: 20, clientY: 20 });
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 40, clientY: 20 });
    fireEvent.pointerUp(canvas, { pointerId: 1 });
    await act(async () => resolve([{ id: entityId, kind: 'entity' }]));
    act(() => vi.advanceTimersByTime(650));
    expect(test.submit).not.toHaveBeenCalled();
  });

  it('cancels long-press deletion when a second finger touches the canvas', async () => {
    vi.useFakeTimers();
    const test = harness();
    test.frame.pickAt = vi.fn().mockResolvedValue([{ id: entityId, kind: 'entity' }]);
    test.session.getState().doc = {
      ...doc,
      entities: { [entityId]: { ...doc.entities[entityId]!, prefab: 'scenery:tree' } },
    };
    render(
      <GizmoOverlay
        frame={test.frame}
        manifest={manifest}
        session={test.session}
        snap={{ version: 1, enabled: false, grid: 1 }}
      />,
    );
    const canvas = screen.getByLabelText('Editor canvas');
    fireEvent.pointerDown(canvas, { pointerId: 1, pointerType: 'touch', clientX: 20, clientY: 20 });
    await act(async () => {});
    fireEvent.pointerDown(canvas, { pointerId: 2, pointerType: 'touch', clientX: 30, clientY: 30 });
    act(() => vi.advanceTimersByTime(650));
    expect(test.submit).not.toHaveBeenCalled();
  });

  it('drags a scenery item directly on the ground with touch', async () => {
    const test = harness();
    test.session.getState().doc = {
      ...doc,
      entities: { [entityId]: { ...doc.entities[entityId]!, prefab: 'scenery:tree' } },
    };
    test.frame.pickAt = vi.fn().mockResolvedValue([{ kind: 'entity', id: entityId }]);
    test.frame.project = vi.fn().mockResolvedValueOnce([1, 0, 1]).mockResolvedValueOnce([3, 0, 2]);
    render(
      <GizmoOverlay
        frame={test.frame}
        manifest={{ ...manifest, dimension: '3d', capabilities: ['editor.project'] }}
        session={test.session}
        snap={{ version: 1, enabled: true, grid: 1 }}
      />,
    );
    const canvas = screen.getByLabelText('Editor canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 60 } as DOMRect);
    fireEvent.pointerDown(canvas, { pointerId: 1, pointerType: 'touch', clientX: 10, clientY: 10 });
    await act(async () => {});
    fireEvent.pointerMove(canvas, { pointerId: 1, pointerType: 'touch', clientX: 40, clientY: 30 });
    fireEvent.pointerUp(canvas, { pointerId: 1 });
    await act(async () => {});
    expect(test.commitStroke).toHaveBeenCalledOnce();
    expect(test.commitStroke.mock.calls[0]?.[0][0].doc.entities[entityId].props.pose.position).toEqual([12, 10, 1]);
  });

  it('moves painted scenery on both screen axes without changing depth', async () => {
    const test = harness();
    test.session.getState().doc = {
      ...doc,
      entities: { [entityId]: { ...doc.entities[entityId]!, prefab: 'scenery:tree' } },
    };
    test.frame.pickAt = vi.fn().mockResolvedValue([{ kind: 'entity', id: entityId }]);
    test.frame.project = vi.fn().mockResolvedValueOnce([1, 2, 0]).mockResolvedValueOnce([3, 5, 0]);
    render(
      <GizmoOverlay
        frame={test.frame}
        manifest={{ ...manifest, dimension: '2d', capabilities: ['editor.project'] }}
        session={test.session}
        snap={{ version: 1, enabled: true, grid: 1 }}
      />,
    );
    const canvas = screen.getByLabelText('Editor canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 60 } as DOMRect);
    fireEvent.pointerDown(canvas, { pointerId: 1, pointerType: 'touch', clientX: 10, clientY: 10 });
    await act(async () => {});
    fireEvent.pointerMove(canvas, { pointerId: 1, pointerType: 'touch', clientX: 40, clientY: 30 });
    fireEvent.pointerUp(canvas, { pointerId: 1 });
    await act(async () => {});
    expect(test.commitStroke.mock.calls[0]?.[0][0].doc.entities[entityId].props.pose.position).toEqual([12, 13, 0]);
  });

  it('uses screen axes for tagged sprites in a painted 3D scene', async () => {
    const test = harness();
    test.session.getState().doc = {
      ...doc,
      globals: { 'scenery.backdrop': { assetId: 'forest' } },
      entities: { [entityId]: { ...doc.entities[entityId]!, prefab: 'scenery:tree' } },
    };
    test.frame.pickAt = vi.fn().mockResolvedValue([{ kind: 'entity', id: entityId }]);
    test.frame.project = vi.fn().mockResolvedValueOnce([1, 2, 0]).mockResolvedValueOnce([3, 5, 0]);
    render(
      <GizmoOverlay
        frame={test.frame}
        manifest={{
          ...manifest,
          dimension: '3d',
          capabilities: ['editor.project'],
          palette: {
            categories: [],
            items: [{ prefab: 'scenery:tree', label: 'Tree', category: 'trees', tag: 'painted-sprite' }],
          },
        }}
        session={test.session}
        snap={{ version: 1, enabled: true, grid: 1 }}
      />,
    );
    const canvas = screen.getByLabelText('Editor canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 60 } as DOMRect);
    fireEvent.pointerDown(canvas, { pointerId: 1, pointerType: 'touch', clientX: 10, clientY: 10 });
    await act(async () => {});
    fireEvent.pointerMove(canvas, { pointerId: 1, pointerType: 'touch', clientX: 40, clientY: 30 });
    fireEvent.pointerUp(canvas, { pointerId: 1 });
    await act(async () => {});
    expect(test.commitStroke.mock.calls[0]?.[0][0].doc.entities[entityId].props.pose.position).toEqual([12, 13, 0]);
  });

  it('pinches and rotates a scenery item as one undoable stroke', async () => {
    const test = harness();
    test.session.getState().doc = {
      ...doc,
      entities: { [entityId]: { ...doc.entities[entityId]!, prefab: 'scenery:tree' } },
    };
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
    fireEvent.pointerMove(canvas, { pointerId: 2, pointerType: 'touch', clientX: 10, clientY: 30 });
    fireEvent.pointerUp(canvas, { pointerId: 2, pointerType: 'touch' });
    expect(test.commitStroke).toHaveBeenCalledOnce();
    const changed = test.commitStroke.mock.calls[0]?.[0][0].doc.entities[entityId].props;
    expect(changed.scale).toEqual([2, 2, 2]);
    expect(changed.pose.rotationY).toBeCloseTo(90);
  });

  it('restores the design when a pinch is cancelled', async () => {
    const test = harness();
    test.session.getState().doc = {
      ...doc,
      entities: { [entityId]: { ...doc.entities[entityId]!, prefab: 'scenery:tree' } },
    };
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
    fireEvent.pointerCancel(canvas, { pointerId: 2, pointerType: 'touch' });
    expect(test.commitStroke).not.toHaveBeenCalled();
    expect(test.frame.applyDesign).toHaveBeenLastCalledWith(4, test.session.getState().doc, []);
  });

  describe('carrying a palette piece onto the game with a finger', () => {
    /* A phone has no pointer outside the finger: the creator presses a goblin in the palette below the game, drags it
       up and lets go over the dungeon. The finger stays captured by the palette piece, so the canvas only sees it when
       the palette carries the press across (ticket 1363). */
    const palette: GameManifest['palette'] = {
      categories: [{ id: 'monsters', label: 'Monsters', kind: 'items' }],
      items: [{ prefab: 'goblin1', label: 'Goblin Scout', category: 'monsters' }],
    };
    function editor() {
      const test = harness();
      function Editor() {
        const [prefab, setPrefab] = useState<string>();
        return (
          <>
            <GizmoOverlay
              activePrefab={prefab}
              frame={test.frame}
              manifest={manifest}
              session={test.session}
              snap={{ version: 1, enabled: false, grid: 1 }}
            />
            <Palette palette={palette} onPick={setPrefab} />
          </>
        );
      }
      render(<Editor />);
      const canvas = screen.getByLabelText('Editor canvas');
      vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(rect(0, 0, 100, 60));
      const tray = document.querySelector('.editor-palette')!;
      vi.spyOn(tray, 'getBoundingClientRect').mockReturnValue(rect(0, 60, 100, 40));
      const goblin = screen.getByRole('button', { name: 'Goblin Scout' });
      const touch = (type: 'pointerDown' | 'pointerMove' | 'pointerUp', clientX: number, clientY: number) =>
        fireEvent[type](goblin, { pointerId: 7, pointerType: 'touch', clientX, clientY });
      return { test, touch };
    }
    const rect = (left: number, top: number, width: number, height: number) =>
      ({ left, top, width, height, right: left + width, bottom: top + height }) as DOMRect;

    it('places the piece where the finger lets go over the game', async () => {
      const { test, touch } = editor();
      touch('pointerDown', 50, 80);
      touch('pointerMove', 50, 70);
      expect(screen.queryByRole('status')).toBeNull();
      touch('pointerMove', 30, 20);
      expect(screen.getByRole('status')).toHaveTextContent('goblin1');
      touch('pointerUp', 30, 20);
      expect(test.frame.validatePlacement).toHaveBeenLastCalledWith('goblin1', { position: [30, 20, 0] });
      await act(async () => test.placement({ ok: true }));
      expect(test.submit).toHaveBeenCalledOnce();
    });

    it('puts the piece back when the finger returns to the palette before letting go', async () => {
      const { test, touch } = editor();
      touch('pointerDown', 50, 80);
      touch('pointerMove', 30, 20);
      touch('pointerMove', 50, 80);
      touch('pointerUp', 50, 80);
      await act(async () => test.placement({ ok: true }));
      expect(test.submit).not.toHaveBeenCalled();
      expect(screen.queryByRole('status')).toBeNull();
    });
  });

  it('uses game projection for a 3D placement, including a quick release', async () => {
    const test = harness();
    test.frame.project = vi.fn().mockResolvedValue([2, 0, -1]);
    render(
      <GizmoOverlay
        activePrefab="skeleton"
        frame={test.frame}
        manifest={{ ...manifest, dimension: '3d', capabilities: ['editor.project'] }}
        session={test.session}
        snap={{ version: 1, enabled: true, grid: 1 }}
      />,
    );
    const canvas = screen.getByLabelText('Editor canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 60 } as DOMRect);
    fireEvent.pointerDown(canvas, { clientX: 25, clientY: 30, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 25, clientY: 30, pointerId: 1 });
    await act(async () => {});
    expect(test.frame.project).toHaveBeenCalledWith(0.25, 0.5, 'skeleton');
    expect(test.frame.validatePlacement).toHaveBeenCalledWith('skeleton', { position: [2, 0, -1] });
    await act(async () => test.placement({ ok: true }));
    expect(test.submit).toHaveBeenCalledOnce();
  });

  it('places scenery in the scene level rather than the camera view', async () => {
    const test = harness();
    test.frame.project = vi.fn().mockResolvedValue([2, 0, -1]);
    render(
      <GizmoOverlay
        activePrefab="scenery:tree"
        frame={test.frame}
        manifest={{ ...manifest, view: 'iso', dimension: '3d', capabilities: ['editor.project'] }}
        session={test.session}
        snap={{ version: 1, enabled: false, grid: 1 }}
      />,
    );
    const canvas = screen.getByLabelText('Editor canvas');
    fireEvent.pointerDown(canvas, { clientX: 25, clientY: 30, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 25, clientY: 30, pointerId: 1 });
    await act(async () => {});
    await act(async () => test.placement({ ok: true }));
    expect(test.submit).toHaveBeenCalledWith(
      expect.objectContaining({
        patches: [expect.objectContaining({ value: expect.objectContaining({ level: 'main' }) })],
      }),
    );
  });

  it('does not place a projected item after the pointer is cancelled', async () => {
    const test = harness();
    let finish!: (position: [number, number, number] | null) => void;
    test.frame.project = vi.fn(
      () =>
        new Promise<[number, number, number] | null>((resolve) => {
          finish = resolve;
        }),
    );
    render(
      <GizmoOverlay
        activePrefab="skeleton"
        frame={test.frame}
        manifest={{ ...manifest, dimension: '3d', capabilities: ['editor.project'] }}
        session={test.session}
        snap={{ version: 1, enabled: true, grid: 1 }}
      />,
    );
    const canvas = screen.getByLabelText('Editor canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 60 } as DOMRect);
    fireEvent.pointerDown(canvas, { clientX: 25, clientY: 30, pointerId: 1 });
    fireEvent.pointerCancel(canvas, { pointerId: 1 });
    await act(async () => finish([2, 0, -1]));
    expect(test.frame.validatePlacement).not.toHaveBeenCalled();
    expect(test.submit).not.toHaveBeenCalled();
  });
  it.each([false, true])('echoes a picked target as the session selection with readOnly=%s', (readOnly) => {
    const test = harness([entityId]);
    test.session.setState({ readOnly });
    render(
      <GizmoOverlay
        frame={test.frame}
        manifest={manifest}
        session={test.session}
        snap={{ version: 1, enabled: true, grid: 1 }}
      />,
    );
    const canvas = screen.getByLabelText('Editor canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 10, top: 20, width: 100, height: 80 } as DOMRect);

    fireEvent.pointerDown(canvas, { clientX: 60, clientY: 60, pointerId: 1 });
    test.picked([{ id: entityId, kind: 'entity' }]);

    expect(test.frame.pick).toHaveBeenCalledWith(0.5, 0.5);
    expect(test.setSelection).toHaveBeenCalledWith([entityId]);
    expect(test.frame.select).toHaveBeenCalledWith([entityId]);
    expect(test.submit).not.toHaveBeenCalled();
    expect(screen.queryAllByRole('button', { name: 'Move skeleton forward' })).toHaveLength(readOnly ? 0 : 1);
  });

  it('does not place an invalid ghost and submits exactly once after valid revalidation', async () => {
    vi.useFakeTimers();
    const test = harness();
    render(
      <GizmoOverlay
        activePrefab="skeleton"
        frame={test.frame}
        manifest={manifest}
        session={test.session}
        snap={{ version: 1, enabled: true, grid: 1 }}
      />,
    );
    const canvas = screen.getByLabelText('Editor canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 60 } as DOMRect);

    fireEvent.pointerDown(canvas, { clientX: 10, clientY: 10, pointerId: 1 });
    await act(async () => {
      test.placement({ ok: false, reason: 'blocked' });
      await Promise.resolve();
    });
    expect(screen.getByRole('status')).toHaveAttribute('data-state', 'invalid');
    fireEvent.pointerUp(canvas, { clientX: 10, clientY: 10, pointerId: 1 });
    expect(test.submit).not.toHaveBeenCalled();

    await act(async () => vi.advanceTimersByTimeAsync(70));
    fireEvent.pointerDown(canvas, { clientX: 20, clientY: 20, pointerId: 2 });
    fireEvent.pointerUp(canvas, { clientX: 20, clientY: 20, pointerId: 2 });
    await act(async () => {
      test.placement({ ok: true });
      await Promise.resolve();
    });

    expect(test.submit).toHaveBeenCalledOnce();
  });

  it('coalesces forty translate pointer events and exposes a matching bounded stepper', () => {
    const test = harness([entityId]);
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
    const handle = screen.getByRole('button', { name: 'Move skeleton' });

    fireEvent.pointerDown(handle, { clientX: 10, clientY: 10, pointerId: 3 });
    for (let index = 1; index <= 40; index += 1) {
      fireEvent.pointerMove(canvas, { clientX: 10 + index, clientY: 10, pointerId: 3 });
    }
    fireEvent.pointerUp(canvas, { clientX: 50, clientY: 10, pointerId: 3 });

    expect(test.commitStroke).toHaveBeenCalledOnce();
    expect(test.commitStroke.mock.calls[0]?.[0]).toHaveLength(40);
    fireEvent.click(screen.getByRole('button', { name: 'Move skeleton backward' }));
    expect(test.submit).toHaveBeenCalledOnce();
  });

  it('moves a legacy 2D entity relative to its existing position', async () => {
    const test = harness([entityId]);
    const current = test.session.getState().doc;
    test.session.getState().doc = {
      ...current,
      entities: { ...current.entities, [entityId]: { ...current.entities[entityId]!, props: { x: 400, y: 320 } } },
    };
    test.frame.project = vi.fn().mockResolvedValueOnce([400, 320, 0]).mockResolvedValueOnce([420, 330, 0]);
    render(
      <GizmoOverlay
        frame={test.frame}
        manifest={{ ...manifest, capabilities: ['editor.project'] }}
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
    await act(async () => {});
    expect(test.commitStroke.mock.calls[0]?.[0][0].doc.entities[entityId].props.pose.position).toEqual([420, 330, 0]);
  });

  it('moves 3D items by the projected ground delta even when released before projection finishes', async () => {
    const test = harness([entityId]);
    test.frame.project = vi.fn().mockResolvedValueOnce([1, 0, 1]).mockResolvedValueOnce([3, 0, 2]);
    render(
      <GizmoOverlay
        frame={test.frame}
        manifest={{ ...manifest, dimension: '3d', capabilities: ['editor.project'] }}
        session={test.session}
        snap={{ version: 1, enabled: true, grid: 1 }}
      />,
    );
    const canvas = screen.getByLabelText('Editor canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 60 } as DOMRect);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Move skeleton' }), {
      clientX: 10,
      clientY: 10,
      pointerId: 3,
    });
    fireEvent.pointerMove(canvas, { clientX: 50, clientY: 30, pointerId: 3 });
    fireEvent.pointerUp(canvas, { clientX: 50, clientY: 30, pointerId: 3 });
    await act(async () => {});
    expect(test.commitStroke).toHaveBeenCalledOnce();
    expect(test.commitStroke.mock.calls[0]?.[0][0].doc.entities[entityId].props.pose.position).toEqual([12, 10, 1]);
  });

  it('discards a cancelled drag and restores the authoritative design', () => {
    const test = harness([entityId]);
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
    fireEvent.pointerCancel(canvas, { pointerId: 4 });

    expect(test.commitStroke).not.toHaveBeenCalled();
    expect(test.frame.applyDesign).toHaveBeenLastCalledWith(4, doc, []);
  });
});
