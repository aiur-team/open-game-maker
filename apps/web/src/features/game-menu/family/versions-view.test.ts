import { expect, it } from 'vitest';

import { mergeView, releasesView, viewFrom, withStep } from './versions-view';

const query = (text: string) => new URLSearchParams(text);

it('comes back to the step that its address was written for', () => {
  for (const step of [
    { kind: 'publish' },
    { kind: 'rollback', release: 'r2' },
    { kind: 'merge', target: 'main', source: 'forest', plan: undefined },
    { kind: 'merge', target: 'main', source: undefined, plan: 'p1' },
  ] as const) {
    expect(viewFrom(withStep(query('v=forest&step=old&release=r9'), step))).toMatchObject({ step, version: 'forest' });
  }
  expect(withStep(query('v=forest&step=merge&target=main&plan=p1'), undefined).toString()).toBe('v=forest');
});

it('shows the list when an address names a step without what the step needs', () => {
  for (const text of ['step=rollback', 'step=merge&target=main', 'step=merge&source=forest', 'step=what', '']) {
    expect(viewFrom(query(text)).step).toBeUndefined();
  }
});

it.each([
  ['', 'open=main'],
  ['v=forest', 'v=forest&open=main'],
  ['action=publish', 'step=publish'],
  ['action=rollback', 'open=earlier'],
])('leads the old releases address "%s" to "%s"', (old, next) => {
  expect(releasesView(query(old)).toString()).toBe(next);
});

it.each([
  ['source=forest&target=main', undefined, 'step=merge&target=main&source=forest'],
  ['target=main', 'p1', 'step=merge&target=main&plan=p1'],
  ['', undefined, ''],
])('leads the old merge address "%s" with plan %s to "%s"', (old, plan, next) => {
  expect(mergeView(query(old), plan).toString()).toBe(next);
});
