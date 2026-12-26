// Preloaded into a booted API (`--import`): prints which module starts each background loop, and blocks every request.
const real = { setInterval: globalThis.setInterval, setTimeout: globalThis.setTimeout };
const report = (line: object) => console.log(JSON.stringify(line));

// The calling modules, nearest first, as `<workspace>/<path>`; undefined for a library or Node frame.
const callers = () =>
  (new Error().stack ?? '')
    .split('\n')
    .slice(3)
    .map((frame) => /\/(?:services|packages)\/([\w-]+\/)(?:src|dist)\/(.+)\.[jt]s:/u.exec(frame))
    .map((match) => match?.[1] && `${match[1]}${match[2]}`);

globalThis.setInterval = Object.assign((...args: Parameters<typeof setInterval>) => {
  report({ loop: callers().find(Boolean) ?? 'library' });
  return real.setInterval(...args);
}, real.setInterval) as typeof setInterval;

// A loop may also re-arm a timeout. Libraries use timeouts for single requests, so only our own calls count, once each.
const rearmed = new Set<string>();
globalThis.setTimeout = Object.assign((...args: Parameters<typeof setTimeout>) => {
  const [module] = callers();
  if (module && !rearmed.has(module)) {
    rearmed.add(module);
    report({ loop: module });
  }
  return real.setTimeout(...args);
}, real.setTimeout) as typeof setTimeout;

globalThis.fetch = async (input) => {
  report({ request: input instanceof Request ? input.url : String(input) });
  throw new TypeError('blocked by the boot probe');
};
