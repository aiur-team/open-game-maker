import type { GameManifest, HostApi } from '@ogm/contracts';

type ControlSets = NonNullable<GameManifest['inputs']['controls']>;
type Controls = NonNullable<HostApi['controls']>;
type ControlsRequest = Parameters<Controls['set']>[0];

/** The host's pointer or touch surface covers the frame. Yield it while the in-frame text field needs trusted taps. */
export function trackLoveControls(sets: ControlSets, changed: () => void = () => {}) {
  /* The host may draw the `landscape` set instead, and only it knows how the phone is held. */
  const covers = (layout: string) =>
    [sets[layout], sets[sets[layout]?.landscape ?? '']].some((set) => set?.pointer || set?.touchEvents);
  let requested: ControlsRequest = { layout: 'gameplay' };
  let textActive = false;
  let yielded = false;
  let send: Controls['set'] | undefined;

  function apply() {
    if (!send) return;
    const shouldYield = textActive && covers(requested.layout);
    if (shouldYield && yielded) return;
    yielded = shouldYield;
    send(yielded ? { layout: 'none' } : requested);
    changed();
  }

  return {
    pointer: () => (yielded || requested.layout === 'none' ? undefined : sets[requested.layout]?.pointer),
    setTextInputActive(active: boolean) {
      if (textActive === active) return;
      textActive = active;
      if (yielded || (active && covers(requested.layout))) apply();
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
