import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AnimationPreview } from './AnimationPreview';

const stages = vi.hoisted(() => ({
  load: vi.fn<(...args: unknown[]) => Promise<string | undefined>>(),
  instances: [] as Array<{
    load: ReturnType<typeof vi.fn>;
    render: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
    capturePose: ReturnType<typeof vi.fn>;
  }>,
}));
vi.mock('./animation-stage', () => ({
  AnimationStage: class {
    load = vi.fn((...args: unknown[]) => stages.load(...args) ?? Promise.resolve(undefined));
    render = vi.fn();
    dispose = vi.fn();
    capturePose = vi.fn((name: string) => `data:image/webp,${name}`);
    constructor() {
      stages.instances.push(this);
    }
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  stages.load.mockReset();
  stages.instances.length = 0;
  window.history.replaceState({}, '', '/');
});

it('renders the requested settled animation frame in capture mode', async () => {
  window.history.replaceState({}, '', '/?capture');
  const raf = vi.fn();
  vi.stubGlobal('requestAnimationFrame', raf);
  const view = render(<AnimationPreview source="/rig.glb" clips={[{ name: 'Attack', duration_s: 2 }]} />);
  const target = window as typeof window & { __frame: (seconds: number) => Promise<void> };
  await act(async () => target.__frame(0.75));
  expect(stages.instances[0]!.render).toHaveBeenCalledWith(0.75, true);
  expect(raf).not.toHaveBeenCalled();
  view.unmount();
});

it('uses the supplied compatible stand-in as the default animation model', () => {
  const view = render(
    <AnimationPreview source="/motions.glb" defaultRigSource="/knight.glb" clips={[{ name: 'Walk', duration_s: 1 }]} />,
  );
  expect(stages.instances[0]!.load).toHaveBeenCalledWith('/motions.glb', 'Walk', '/knight.glb');
  view.unmount();
});

it.each(['default', 'compare', 'hero'])('uses the decoded stage to fill missing poses in %s mode', async (mode) => {
  window.history.replaceState({}, '', '/?capture');
  render(
    <AnimationPreview
      source="/motion.glb"
      rigSource="/knight.glb"
      compare={mode === 'compare'}
      poseThumbnails
      clips={[
        { name: 'Idle', duration_s: 1, thumb: '/idle.webp' },
        { name: 'Roll', duration_s: 1 },
        { name: 'Attack', duration_s: 2 },
      ]}
    />,
  );
  if (mode === 'hero') fireEvent.click(screen.getByRole('button', { name: 'Game hero rig' }));
  const target = window as typeof window & { __frame: (seconds: number) => Promise<void> };
  await act(async () => target.__frame(0.75));
  const stage = stages.instances[mode === 'hero' ? 1 : 0];
  expect(stages.instances).toHaveLength(mode === 'default' ? 1 : 2);
  expect(stage!.capturePose.mock.calls.map(([name]) => name)).toEqual(['Roll', 'Attack']);
  for (const [name, src] of [
    ['Idle', '/idle.webp'],
    ['Roll', 'data:image/webp,Roll'],
    ['Attack', 'data:image/webp,Attack'],
  ] as const) {
    expect(screen.getByRole('button', { name: new RegExp(name) }).querySelector('img')).toHaveAttribute('src', src);
  }
  expect(stage!.render).toHaveBeenLastCalledWith(0.75, true);
});

it('offers the embedded mannequin and an alternate rig without forcing a replacement in the default view', () => {
  render(
    <AnimationPreview
      source="/motion.glb"
      rigSource="/knight.glb"
      fallbackRigSource="/stand-in.glb"
      clips={[{ name: 'Walk', duration_s: 1 }]}
    />,
  );
  expect(stages.instances[0]!.load).toHaveBeenCalledWith(
    '/motion.glb',
    'Walk',
    undefined,
    undefined,
    undefined,
    '/stand-in.glb',
  );
  const mannequin = screen.getByRole('button', { name: 'Mannequin' });
  const hero = screen.getByRole('button', { name: 'Game hero rig' });
  expect(mannequin).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(hero);
  expect(hero).toHaveAttribute('aria-pressed', 'true');
  expect(stages.instances.at(-1)!.load).toHaveBeenCalledWith('/motion.glb', 'Walk', '/knight.glb');
  fireEvent.click(mannequin);
  expect(mannequin).toHaveAttribute('aria-pressed', 'true');
  expect(stages.instances.at(-1)!.load).toHaveBeenCalledWith(
    '/motion.glb',
    'Walk',
    undefined,
    undefined,
    undefined,
    '/stand-in.glb',
  );
});

it('uses the primary stage for poses if the secondary comparison cannot load', async () => {
  window.history.replaceState({}, '', '/?capture');
  stages.load.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Secondary unavailable'));
  render(
    <AnimationPreview
      source="/motion.glb"
      compare
      poseThumbnails
      clips={[
        { name: 'Walk', duration_s: 1 },
        { name: 'Roll', duration_s: 1, source: '/other.glb' },
      ]}
    />,
  );
  const target = window as typeof window & { __frame: (seconds: number) => Promise<void> };
  await act(async () => target.__frame(0.75));
  expect(screen.getByRole('button', { name: /Walk/ }).querySelector('img')).toHaveAttribute(
    'src',
    'data:image/webp,Walk',
  );
});

it('passes the default rig companions separately from animation companions', () => {
  const clipResources = [{ path: 'clip.bin', url: '/api/catalog/clip-file' }];
  const rigResources = [{ path: 'hero.bin', url: '/api/catalog/hero-file' }];
  render(
    <AnimationPreview
      source="/clip/model.gltf"
      defaultRigSource="/hero/model.gltf"
      rigResources={rigResources}
      clips={[{ name: 'Walk', duration_s: 1, resources: clipResources }]}
    />,
  );
  expect(stages.instances[0]!.load).toHaveBeenCalledWith(
    '/clip/model.gltf',
    'Walk',
    '/hero/model.gltf',
    clipResources,
    rigResources,
  );
});

it('loads the resources belonging to each selected animation source', () => {
  const clips = [
    { name: 'Idle', duration_s: 1, source: '/one.gltf', resources: [{ path: 'one.bin', url: '/one.bin' }] },
    { name: 'Attack', duration_s: 1, source: '/two.gltf', resources: [{ path: 'two.bin', url: '/two.bin' }] },
  ];
  const view = render(<AnimationPreview source="/one.gltf" clips={clips} />);
  expect(stages.instances.at(-1)!.load).toHaveBeenCalledWith('/one.gltf', 'Idle', undefined, clips[0]!.resources);
  fireEvent.click(screen.getByRole('button', { name: /Attack/ }));
  expect(stages.instances.at(-1)!.load).toHaveBeenCalledWith('/two.gltf', 'Attack', undefined, clips[1]!.resources);
  view.unmount();
});

it('sends the same playhead to both views and releases them on unmount', () => {
  let callback: FrameRequestCallback = () => {};
  vi.stubGlobal('requestAnimationFrame', (next: FrameRequestCallback) => {
    callback = next;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const clips = [
    { name: 'Attack', duration_s: 2 },
    { name: 'Roll', duration_s: 1, source: '/other.glb' },
  ];
  const compareChange = vi.fn();
  const view = render(
    <AnimationPreview source="/rig.glb" rigSource="/hero.glb" clips={clips} onCompareChange={compareChange} />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Game hero rig' }));
  fireEvent.click(screen.getByRole('button', { name: 'Compare two' }));
  expect(compareChange).toHaveBeenCalledWith(true);
  const pair = stages.instances.slice(-2);
  expect(pair.map((stage) => stage.load.mock.calls[0])).toEqual([
    ['/rig.glb', 'Attack', '/hero.glb'],
    ['/other.glb', 'Roll', '/hero.glb'],
  ]);
  act(() => {
    callback(1000);
    callback(1500);
  });
  expect(pair[0]!.render).toHaveBeenLastCalledWith(0.5, true);
  expect(pair[1]!.render).toHaveBeenLastCalledWith(0.5, true);
  const count = stages.instances.length;
  fireEvent.click(screen.getByRole('button', { name: 'Loop' }));
  act(() => callback(2000));
  expect(stages.instances).toHaveLength(count);
  expect(pair[0]!.render).toHaveBeenLastCalledWith(1, false);
  expect(pair[1]!.render).toHaveBeenLastCalledWith(1, false);
  view.unmount();
  expect(pair.every((stage) => stage.dispose.mock.calls.length === 1)).toBe(true);
});

it('keeps only play, position and loop in the compact editor layout', () => {
  const clips = [
    { name: 'Knight_Slash', duration_s: 0.8, note: 'Now' },
    { name: 'Sword_Attack', duration_s: 1.3 },
  ];
  const view = render(<AnimationPreview compact source="/rig.glb" license="CC0" clips={clips} />);
  expect(screen.getByRole('button', { name: /Knight slash\s*Now/ })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '1×' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Compare two' })).not.toBeInTheDocument();
  expect(screen.queryByText('CC0')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument();
  expect(screen.getByRole('slider', { name: 'Playback position' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Loop' })).toHaveAttribute('aria-pressed', 'true');
  view.unmount();
});

it('lets the parent own the compare toggle', () => {
  const clips = [
    { name: 'Attack', duration_s: 1 },
    { name: 'Roll', duration_s: 1 },
  ];
  const view = render(<AnimationPreview compare source="/rig.glb" clips={clips} />);
  expect(stages.instances).toHaveLength(2);
  view.unmount();
});

it('compares the first clip with the one playing when the parent opens compare', () => {
  const clips = [
    { name: 'Now', duration_s: 1 },
    { name: 'Other', duration_s: 1 },
    { name: 'Picked', duration_s: 1 },
  ];
  const view = render(<AnimationPreview compact compare={false} source="/rig.glb" clips={clips} />);
  fireEvent.click(screen.getByRole('button', { name: /Picked/ }));
  view.rerender(<AnimationPreview compare source="/rig.glb" clips={clips} />);
  const pair = stages.instances.slice(-2);
  expect(pair.map((stage) => stage.load.mock.calls[0]![1])).toEqual(['Now', 'Picked']);
  view.rerender(<AnimationPreview compact compare={false} source="/rig.glb" clips={clips} />);
  expect(stages.instances.at(-1)!.load.mock.calls[0]![1]).toBe('Picked');
  view.unmount();
});
