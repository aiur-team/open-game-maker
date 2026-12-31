import { expect, type Locator, type Page } from '@playwright/test';

import { installPad } from './test-pad';
import { walkSheet } from './walk-sheet';

/** The sizes the UI test rules ask for. */
const SIZES = {
  phone: { width: 390, height: 844 },
  'phone sideways': { width: 844, height: 390 },
  desktop: { width: 1440, height: 900 },
} as const;
type Size = keyof typeof SIZES;

type Walked = {
  name: string;
  /** Opens it as a person does, with sample data, and returns the sheet. */
  open(page: Page): Promise<Locator>;
  /** The sizes it exists at, when it is another thing elsewhere. */
  sizes?: Size[];
  /** It stands beside the page, not over it: the focus may leave it. */
  docked?: boolean;
  /** Open faults, each with its ticket. The walk still fails on any other fault, and once one of these is gone. */
  known?: { ticket: string; fault: RegExp; sizes?: Size[] }[];
};
/** A sheet nothing walks yet, with what is missing. */
type Todo = { name: string; todo: string };
export type SheetEntry = Walked | Todo;

type SheetTest = { title: string; todo?: true; run(page: Page): Promise<void> };

/** One test for each sheet and size. The spec declares them, so that CI's timings count them to its file. */
export function sheetTests(entries: SheetEntry[]): SheetTest[] {
  return entries.flatMap((entry): SheetTest[] => {
    if ('todo' in entry)
      return [{ title: `todo: ${entry.name} (${entry.todo})`, todo: true, run: () => Promise.resolve() }];
    return (entry.sizes ?? (Object.keys(SIZES) as Size[])).map((size) => ({
      title: `${entry.name}, ${size}`,
      run: (page) => walkEntry(page, entry, size),
    }));
  });
}

async function walkEntry(page: Page, entry: Walked, size: Size) {
  await page.route('**/*', (route) => {
    const { hostname } = new URL(route.request().url());
    return hostname === '127.0.0.1' || hostname === 'localhost' ? route.fallback() : route.abort();
  });
  await installPad(page);
  await page.setViewportSize(SIZES[size]);
  const sheet = await entry.open(page);
  await expect(sheet).toBeVisible();
  const faults = await walkSheet(page, sheet, { docked: entry.docked });
  const known = (entry.known ?? []).filter(({ sizes }) => !sizes || sizes.includes(size));
  expect(faults.filter((line) => !known.some(({ fault }) => fault.test(line)))).toEqual([]);
  for (const { ticket, fault } of known)
    expect(faults, `${ticket} looks fixed: take it off this sheet's known faults`).toContainEqual(
      expect.stringMatching(fault),
    );
}
