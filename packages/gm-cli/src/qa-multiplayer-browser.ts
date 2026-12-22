import type { QaPage } from './qa-multiplayer-types.js';

export type ConsoleErrors = { count: number; seen: string[] };

/** A failed request's status and route. Anything in the path that could be an ID or an invite becomes `*`. */
function failedRoute(text: string, url: string): string {
  const status = /status of (\d{3})/u.exec(text)?.[1];
  if (!status || !URL.canParse(url)) return 'script error';
  const route = new URL(url).pathname
    .split('/')
    .map((part) => (/^(?:v\d|[a-z.-]{0,20})$/u.test(part) ? part : '*'))
    .join('/');
  return `${status} ${route}`;
}

/** Count errors without writing browser messages, invitation codes or cookies to the report. */
export function countConsoleErrors(page: QaPage, errors: ConsoleErrors): void {
  const add = (what: string) => {
    errors.count += 1;
    if (errors.seen.length < 10 && !errors.seen.includes(what)) errors.seen.push(what);
  };
  page.on('pageerror', () => add('script error'));
  page.on('console', (entry) => {
    if (entry.type() === 'error') add(failedRoute(entry.text(), entry.location().url));
  });
}
