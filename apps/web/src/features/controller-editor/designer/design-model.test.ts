import { expect, it } from 'vitest';

import {
  addPreset,
  canAdd,
  canBecome,
  controlNames,
  editControl,
  EMPTY_DESIGN,
  moveControl,
  moveGroup,
  removeControl,
  zoneFrom,
} from './design-model';

const phone = { width: 390, height: 844 };

it('drops a single blank button where it lands', () => {
  const design = addPreset(EMPTY_DESIGN, 'single', 0.3, 0.7, phone);
  expect(design.controls).toEqual([{ id: 'c1', type: 'button', size: 100, x: 0.3, y: 0.7 }]);
  expect(design.groups).toEqual([]);
});

it('drops a diamond as four blank buttons around a centre handle', () => {
  const design = addPreset(EMPTY_DESIGN, 'diamond', 0.5, 0.5, phone);
  expect(design.controls).toHaveLength(4);
  expect(design.controls.every((control) => control.group === design.groups[0]!.id && !control.icon)).toBe(true);
  expect(design.groups[0]).toMatchObject({ kind: 'diamond', x: 0.5, y: 0.5 });
});

it('makes one button of a GameCube set larger and keeps its handle off the buttons', () => {
  const design = addPreset(EMPTY_DESIGN, 'gamecube', 0.5, 0.5, phone);
  const sizes = design.controls.map((control) => control.size);
  expect(Math.max(...sizes)).toBeGreaterThan(Math.min(...sizes));
  expect(design.groups[0]!.x).toBeGreaterThan(0.5);
});

it('moves a set by its handle and a member on its own', () => {
  const placed = addPreset(EMPTY_DESIGN, 'diamond', 0.5, 0.5, phone);
  const group = placed.groups[0]!;
  const moved = moveGroup(placed, group.id, 0.6, 0.4);
  moved.controls.forEach((control, index) => {
    expect(control.x).toBeCloseTo(placed.controls[index]!.x + 0.1);
    expect(control.y).toBeCloseTo(placed.controls[index]!.y - 0.1);
  });
  const nudged = moveControl(moved, moved.controls[0]!.id, 0.1, 0.1);
  expect(nudged.controls[0]).toMatchObject({ x: 0.1, y: 0.1 });
  expect(nudged.groups[0]).toEqual(moved.groups[0]);
});

it('keeps the shape of a set when its handle is dragged past an edge', () => {
  const placed = addPreset(EMPTY_DESIGN, 'diamond', 0.5, 0.5, phone);
  const group = placed.groups[0]!;
  const moved = moveGroup(placed, group.id, -1, 2);
  const gaps = (design: typeof placed) =>
    design.controls.map((control) => [control.x - design.groups[0]!.x, control.y - design.groups[0]!.y]);
  gaps(moved).forEach(([dx, dy], index) => {
    expect(dx).toBeCloseTo(gaps(placed)[index]![0]!);
    expect(dy).toBeCloseTo(gaps(placed)[index]![1]!);
  });
  expect(Math.min(...moved.controls.map((control) => control.x))).toBeCloseTo(0);
  expect(Math.max(...moved.controls.map((control) => control.y))).toBeCloseTo(1);
});

it('turns a button into a floating joystick with an area, and back', () => {
  let design = addPreset(EMPTY_DESIGN, 'single', 0.5, 0.5, phone);
  design = editControl(design, 'c1', { action: 'block' });
  design = editControl(design, 'c1', { type: 'stick' });
  expect(design.controls[0]!.action).toBeUndefined();
  design = editControl(design, 'c1', { float: true, zone: zoneFrom({ x: 0.6, y: 0.9 }, { x: 0.1, y: 0.5 }) });
  expect(design.controls[0]!.zone).toEqual({ x: 0.1, y: 0.5, width: 0.5, height: expect.closeTo(0.4) as number });
  design = editControl(design, 'c1', { type: 'button' });
  expect(design.controls[0]).not.toHaveProperty('zone');
  expect(design.controls[0]).not.toHaveProperty('float');
});

it('drops a set handle once its last member is removed', () => {
  let design = addPreset(EMPTY_DESIGN, 'diamond', 0.5, 0.5, phone);
  const [first, second, third, last] = design.controls.map((control) => control.id);
  for (const id of [first!, second!, third!]) design = removeControl(design, id);
  expect(design.groups).toHaveLength(1);
  expect(removeControl(design, last!).groups).toEqual([]);
});

it('names each placed control by type, in placing order, and renumbers after a removal', () => {
  let design = addPreset(EMPTY_DESIGN, 'single', 0.2, 0.8, phone);
  design = editControl(design, design.controls[0]!.id, { type: 'stick' });
  design = addPreset(design, 'diamond', 0.7, 0.7, phone);
  expect([...controlNames(design).values()]).toEqual(['Joystick 1', 'Button 1', 'Button 2', 'Button 3', 'Button 4']);
  const trimmed = removeControl(design, design.controls[1]!.id);
  expect([...controlNames(trimmed).values()]).toEqual(['Joystick 1', 'Button 1', 'Button 2', 'Button 3']);
});

it('keeps within what the host draws: five buttons and two joysticks', () => {
  let design = addPreset(EMPTY_DESIGN, 'diamond', 0.5, 0.5, phone);
  expect(canAdd(design, 'single')).toBe(true);
  expect(canAdd(design, 'gamecube')).toBe(false);
  design = addPreset(design, 'single', 0.2, 0.2, phone);
  expect(canAdd(design, 'single')).toBe(false);
  const [a, b, c] = design.controls;
  expect(canBecome(design, a!.id, 'stick')).toBe(true);
  design = editControl(design, a!.id, { type: 'stick' });
  design = editControl(design, b!.id, { type: 'stick' });
  expect(canBecome(design, c!.id, 'stick')).toBe(false);
  expect(canBecome(design, a!.id, 'button')).toBe(true);
});
