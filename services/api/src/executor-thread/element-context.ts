import type { ExecutorThreadElement } from '@ogm/contracts';

export function elementContext(element: ExecutorThreadElement): string[] {
  const { component, label, viewport, build } = element;
  return [
    `element ${component}${label ? ` "${label.replaceAll('"', "'")}"` : ''}`,
    `viewport ${viewport}`,
    `web build ${build}`,
  ];
}
