import { isValidElement, type ReactNode } from 'react';

type Screen = { element: ReactNode; load?: () => Promise<void>; children?: Screen[] };

/** Fetch the scripts of a route's screens, so a test can look at the screen itself and not at its loading. */
export async function loadScreens({ element, load, children = [] }: Screen): Promise<void> {
  const screen = (isValidElement(element) ? element.type : {}) as { load?: () => Promise<void> };
  await Promise.all([load?.(), screen.load?.(), ...children.map(loadScreens)]);
}
