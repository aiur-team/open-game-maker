import { SCENE_MODEL_PACK_ADAPTER, type SceneDoc } from '@ogm/contracts/browser';
import { describe, expect, it } from 'vitest';

import { modelPack } from './model-pack';
import { openingView } from './opening-view';

/** 16 by 16 cells of 128 by 64, with a crate on some. */
const scene = (...cells: [number, number][]): SceneDoc => ({
  ...{ schemaVersion: 1, game: 'dusk-helm', scene: 'crypt-hall', packAdapter: SCENE_MODEL_PACK_ADAPTER, hd2d: {} },
  bounds: { width: 16, height: 16 },
  layers: { objects: { kind: 'objects', order: 0 } },
  objects: Object.fromEntries(
    cells.map(([x, y], index) => [`o${index}`, { asset: 't3:pack/crate', layer: 'objects', pose: { x, y } }]),
  ),
});
const phone = { width: 390, height: 844 };
const bars = { top: 188, bottom: 390 };

function opened(doc: SceneDoc, size = phone, inset: Parameters<typeof openingView>[4] = bars) {
  const pack = modelPack(doc);
  const view = openingView(pack, doc, pack.draw(doc), size, inset);
  const at = (x: number, y: number) => {
    const center = pack.cellCenter(doc, { x, y });
    return { x: view.x + center.x * view.scale, y: view.y + center.y * view.scale };
  };
  return { across: 128 * view.scale, at };
}

describe('the view a map opens with', () => {
  it('has all of it between the bars', () => {
    const { across, at } = opened(scene());
    expect(across).toBeCloseTo(366 / 16);
    expect(at(0, 15).x).toBeGreaterThan(12);
    expect(at(15, 0).x).toBeLessThan(378);
    expect(at(0, 0).y).toBeGreaterThan(188);
    expect(at(15, 15).y).toBeLessThan(844 - 390);
  });

  it('has the drawn part in the middle, with cells to work on', () => {
    const inset = { ...bars, cell: [44, 96] as const };
    const room = opened(scene([0, 0], [6, 0], [6, 6], [0, 6]), phone, inset);
    expect(room.across).toBeCloseTo(366 / 8);
    expect(room.at(3, 3).x).toBeCloseTo(195);
    expect(room.at(0, 0).y).toBeGreaterThan(200);
    expect(room.at(6, 6).y).toBeLessThan(844 - 390);
    /* One thing is not drawn larger than on the boards. */
    const alone = opened(scene([2, 9]), { width: 1440, height: 900 }, inset);
    expect(alone.across).toBeCloseTo(96);
    expect(alone.at(2, 9).x).toBeCloseTo(720);
    /* An empty one opens on its own middle, with less room below it than above. */
    const empty = opened(scene(), phone, inset);
    expect(empty.across).toBeCloseTo(44);
    expect(empty.at(7.5, 7.5)).toEqual({ x: expect.closeTo(195), y: expect.closeTo((188 + 844 - 390) / 2 + 11) });
  });

  it('stays in sight on a short phone, where the bars leave nothing', () => {
    const { at } = opened(scene([4, 4]), { width: 390, height: 600 }, { ...bars, cell: [44, 96] });
    expect(at(4, 4)).toEqual({ x: expect.closeTo(195, 1), y: expect.closeTo(250, -1) });
  });
});
