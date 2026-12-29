import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { pushToast } from '../../../lib/notify/slice';
import { useCanvasView } from '../canvas-view';
import { cleanUp, crates, creator, keys, on, openTools, settle } from './tools.testing';

vi.mock('../../../lib/notify/slice', async (original) => ({ ...(await original<object>()), pushToast: vi.fn() }));
beforeEach(() => void vi.mocked(pushToast).mockClear());
afterEach(cleanUp);

type Answer = { ok: true } | { ok: false; reason: string };
const play = vi.fn();
const here = () => screen.queryByRole('button', { name: 'Play from here' });
const { tap } = creator('touch');

/** The level with one crate, in a build that can start its player somewhere unless told otherwise. */
async function open({ supports = ['from'], ...props }: Parameters<typeof openTools>[0] & { supports?: string[] } = {}) {
  play.mockClear();
  const startAt = vi.fn<(at: unknown) => Promise<Answer>>(async () => ({ ok: true }));
  const editor = await openTools({
    ...{ at: 'stage', doc: crates({ crate: [0.5, 0.25] }), bar: { onPlay: play } },
    ...props,
    holds: { startAt, supports: (name: string) => supports.includes(name) } as never,
  });
  return { ...editor, startAt };
}

describe('Play from here', () => {
  it('takes one tap on the spot, and the game plays from there', async () => {
    const editor = await open();
    expect(here()).toBeNull();
    editor.choose('Edit');
    fireEvent.click(here()!);
    expect(here()).toHaveAttribute('aria-pressed', 'true');
    /* Also where a thing stands. */
    await tap(editor, ...on(0.5, 0.25));
    expect(editor.startAt).toHaveBeenCalledExactlyOnceWith({ x: 0.5, y: expect.closeTo(0.2125, 3) });
    expect(play).toHaveBeenCalledOnce();
    expect(editor.session().selection).toEqual([]);
  });

  it('says why the game does not start there, and waits for another spot', async () => {
    const editor = await open();
    editor.choose('Edit');
    fireEvent.click(here()!);
    editor.startAt.mockResolvedValueOnce({ ok: false, reason: 'Outside the level' });
    await tap(editor, 40, 700);
    expect(pushToast).toHaveBeenCalledExactlyOnceWith('Outside the level');
    expect(play).not.toHaveBeenCalled();
    editor.startAt.mockRejectedValueOnce(new Error('timeout'));
    await tap(editor, 40, 700);
    expect(pushToast).toHaveBeenLastCalledWith('The game did not answer');
    await tap(editor, 200, 400);
    expect(play).toHaveBeenCalledOnce();
  });

  it('is over with Escape, a second press and another tool, also while the game answers', async () => {
    const editor = await open();
    editor.choose('Edit');
    fireEvent.click(here()!);
    fireEvent.click(here()!);
    await tap(editor, 200, 600);
    fireEvent.click(here()!);
    await keys(document.body, 'Escape');
    expect(here()).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(here()!);
    editor.choose('Select');
    expect(here()).toBeNull();
    editor.choose('Edit');
    expect(here()).toHaveAttribute('aria-pressed', 'false');
    expect(editor.startAt).not.toHaveBeenCalled();

    let answer: (answer: Answer) => void = () => {};
    editor.startAt.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    fireEvent.click(here()!);
    await tap(editor, 200, 600);
    await tap(editor, 200, 500);
    expect(editor.startAt).toHaveBeenCalledOnce();
    await keys(document.body, 'Escape');
    await act(async () => answer({ ok: true }));
    expect(play).not.toHaveBeenCalled();
  });
});

describe('Play from here in the editor', () => {
  it('gives Edit its view back after the play, and a usual play does not', async () => {
    const editor = await open();
    const seen = () => {
      const { x, y, zoom } = useCanvasView.getState();
      return { x, y, zoom };
    };
    const view = { x: -60, y: -100, zoom: 2 };
    editor.choose('Edit');
    act(() => useCanvasView.setState(view));
    fireEvent.click(here()!);
    await tap(editor, 200, 400);
    editor.play(true);
    expect(seen(), 'the whole picture plays').toEqual({ x: 0, y: 0, zoom: 1 });
    editor.play(false);
    expect(seen()).toEqual(view);
    editor.play(true);
    editor.play(false);
    expect(seen()).toEqual({ x: 0, y: 0, zoom: 1 });
  });

  it('is only there with nothing selected, in a level, for a build that can do it', async () => {
    const editor = await open();
    editor.choose('Edit');
    await tap(editor, ...on(0.5, 0.25));
    expect(editor.session().selection).toEqual(['crate']);
    expect(here()).toBeNull();
    cleanUp();

    const other = await open({ supports: ['mark'] });
    other.choose('Edit');
    expect(here()).toBeNull();
    cleanUp();

    const arena = await open({ at: 'arena', placed: { a: [0.5, 0.25] } });
    arena.choose('Edit');
    await settle();
    expect(here()).toBeNull();
  });

  it('takes the place of the cards on a phone, and stands under them on a desktop', async () => {
    (await open()).choose('Edit');
    const crumbs = () => screen.getByRole('navigation', { name: 'Breadcrumbs' }).textContent;
    expect(crumbs()).toBe('StagePlaced');
    expect(screen.queryByRole('group', { name: 'Subcategories' })).toBeNull();
    cleanUp();
    (await open({ size: 'desktop' })).choose('Edit');
    expect(crumbs()).toBe('StageProps');
    expect(here()!.closest('.sect')).not.toBeNull();
    expect(screen.getByRole('group', { name: 'Subcategories' })).toBeVisible();
  });
});
