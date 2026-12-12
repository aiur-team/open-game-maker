import subset from './subset.json' with { type: 'json' };

export const { blockedGlobals, blockedNavigator, maxImageEdge, maxSaveDepth } = subset;

export function unavailable(api: string): TypeError {
  return new TypeError(subset.unavailable.replace('{api}', () => api));
}

/** Keep the Proxy off the hot path for every member on the facade itself. */
export function guardSurface<T extends object>(surface: T, name: string): Readonly<T> {
  Object.setPrototypeOf(
    surface,
    new Proxy(Object.create(null) as object, {
      get(_target, property) {
        throw unavailable(`${name}.${String(property)}`);
      },
      set(_target, property) {
        throw unavailable(`${name}.${String(property)}`);
      },
    }),
  );
  return Object.freeze(surface);
}
