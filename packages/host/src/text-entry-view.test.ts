// @vitest-environment jsdom

import { expect, it, vi } from 'vitest';
import { mountTextEntry } from './text-entry-view.js';

it("heads the dialog with the game's own words, or with the kind when the game sends none", () => {
  const heading = (request: Parameters<typeof mountTextEntry>[1]) => {
    const view = mountTextEntry(document.body, request, vi.fn());
    const dialog = document.querySelector('[data-gm-text-entry]')!;
    const words = [dialog.getAttribute('aria-label'), dialog.querySelector('h2')?.textContent];
    view?.dispose();
    return words;
  };
  const name = { kind: 'name', maxLength: 10 } as const;
  expect(heading({ ...name, title: "Your ship's name" })).toEqual(["Your ship's name", "Your ship's name"]);
  expect(heading(name)).toEqual(['Your name', 'Your name']);
});
