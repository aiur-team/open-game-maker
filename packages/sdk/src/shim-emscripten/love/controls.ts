import type { GameManifest, HostApi } from '@ogm/contracts';

type ControlSets = NonNullable<GameManifest['inputs']['controls']>;
type Controls = NonNullable<HostApi['controls']>;
type ControlsRequest = Parameters<Controls['set']>[0];

/** The host pointer surface covers the frame. Yield it while the in-frame text field needs trusted taps. */
export function trackLoveControls(sets: ControlSets) {
  let requested: ControlsRequest = { layout: 'gameplay' };
  let textActive = false;
  let yielded = false;
  let send: Controls['set'] | undefined;

  function apply() {
    if (!send) return;
    const shouldYield = textActive && Boolean(sets[requested.layout]?.pointer);
    if (shouldYield && yielded) return;
    yielded = shouldYield;
    send(yielded ? { layout: 'none' } : requested);
  }

  return {
    pointer: () => (yielded || requested.layout === 'none' ? undefined : sets[requested.layout]?.pointer),
    setTextInputActive(active: boolean) {
      if (textActive === active) return;
      textActive = active;
      if (yielded || (active && sets[requested.layout]?.pointer)) apply();
    },
    attach(controls: Controls): () => void {
      const original = controls.set;
      send = (value) => original.call(controls, value);
      const set: Controls['set'] = (value) => {
        requested = {
          layout: value.layout,
          ...(value.badges && { badges: { ...value.badges } }),
          ...(value.disabled && { disabled: { ...value.disabled } }),
        };
        apply();
      };
      controls.set = set;
      return () => {
        try {
          if (controls.set === set && yielded) original.call(controls, requested);
        } finally {
          textActive = false;
          yielded = false;
          send = undefined;
          if (controls.set === set) controls.set = original;
        }
      };
    },
  };
}
