// PlayerName and PlayerName640 use the shared Glass palette and a static handheld backdrop.
// The token fallbacks keep the standalone host usable outside the web application.
export const TEXT_ENTRY_CSS = `
.ogm-handheld-text-entry {
  --te-night: var(--ogm-ground-night, #0f0e16);
  --te-ink: var(--ogm-ink-ink, #f2ead6);
  --te-ink-secondary: var(--ogm-ink-ink-2, rgba(242, 234, 214, .82));
  --te-dark: var(--ogm-ink-dark, #1d1b16);
  --te-go: var(--ogm-role-go, #94d742);
  --te-focus: var(--ogm-role-focus, #6fd6b4);
  --te-focus-width: var(--ogm-component-focus-width, 3px);
  --te-display: var(--ogm-font-display, Fredoka, Nunito, system-ui, sans-serif);
  --te-gloss: var(--ogm-glass-gloss, linear-gradient(180deg, rgba(255, 255, 255, .2), rgba(255, 255, 255, .06) 45%, transparent 80%, rgba(255, 255, 255, .05)));
  --te-card-gloss: linear-gradient(180deg, rgba(255, 255, 255, .1), rgba(255, 255, 255, .02) 45%, transparent 80%);
  --te-card-fill: rgba(14, 13, 20, .3);
  --te-card-fill-hi: rgba(14, 13, 20, .42);
  --te-header: 60px;
  --te-footer: 50px;
  --te-pad: 18px;
  --te-type: 24px;
  --te-key-height: 54px;
  --te-slot-width: 58px;
  --te-slot-height: 66px;
  --te-group-gap: 16px;
  --te-safe-top: env(safe-area-inset-top, 0px);
  --te-safe-bottom: env(safe-area-inset-bottom, 0px);
  --te-left: max(var(--te-pad), env(safe-area-inset-left, 0px));
  --te-right: max(var(--te-pad), env(safe-area-inset-right, 0px));
  box-sizing: border-box;
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100%;
  max-width: none;
  max-height: none;
  overflow: hidden;
  margin: 0;
  padding: 0;
  border: 0;
  background: var(--te-night);
  color: var(--te-ink);
  color-scheme: dark;
}
.ogm-handheld-text-entry * { box-sizing: border-box; }
.ogm-handheld-text-entry::backdrop { background: var(--te-night); }
.ogm-text-entry-glows { position: absolute; inset: 0; pointer-events: none; }
.ogm-text-entry-glows i {
  position: absolute;
  width: 420px;
  height: 420px;
  border-radius: 50%;
  translate: -50% -50%;
  filter: blur(8px);
  background: radial-gradient(closest-side, var(--te-glow), color-mix(in srgb, var(--te-glow) var(--te-falloff), transparent) 55%, transparent);
}
.ogm-text-entry-glows i:nth-child(1) {
  top: 10%; left: 10%;
  --te-glow: var(--ogm-glow-1, rgb(214 93 14 / .34));
  --te-falloff: 38.235%;
}
.ogm-text-entry-glows i:nth-child(2) {
  top: 16%; left: 92%;
  --te-glow: var(--ogm-glow-2, rgb(177 98 134 / .32));
  --te-falloff: 40.625%;
}
.ogm-text-entry-glows i:nth-child(3) {
  top: 92%; left: 30%;
  --te-glow: var(--ogm-glow-3, rgb(69 133 136 / .36));
  --te-falloff: 38.889%;
}
.ogm-text-entry-glows i:nth-child(4) {
  top: 86%; left: 88%;
  --te-glow: var(--ogm-glow-4, rgb(215 153 33 / .22));
  --te-falloff: 36.364%;
}
.ogm-text-entry-title {
  position: absolute;
  inset: var(--te-safe-top) var(--te-right) auto var(--te-left);
  height: var(--te-header);
  margin: 0;
  display: flex;
  align-items: center;
  font: 600 var(--te-type)/1 var(--te-display);
}
.ogm-text-entry-body {
  position: absolute;
  inset: calc(var(--te-header) + var(--te-safe-top)) 0 calc(var(--te-footer) + var(--te-safe-bottom));
  display: flex;
  flex-direction: column;
  overflow: auto;
  overscroll-behavior: contain;
  padding-inline: var(--te-left) var(--te-right);
}
.ogm-text-entry-content {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--te-group-gap);
  width: 100%;
  max-width: 716px;
  margin: auto;
  padding: 6px 0 16px;
  container-type: inline-size;
}
/* When the slots don't fit, the gaps close first, then the slots narrow with their letters. Below 24px the row scrolls.
   The row needs its own width: WebKit sizes a centred one by its letters (#3650). */
.ogm-text-entry-slots {
  --te-gaps: max(1, var(--te-slots) - 1);
  --te-gap: clamp(4px, (100cqi - var(--te-slots) * var(--te-slot-width)) / var(--te-gaps), 10px);
  --te-slot: clamp(24px, (100cqi - var(--te-gaps) * 4px) / var(--te-slots), var(--te-slot-width));
  display: flex;
  gap: var(--te-gap);
  width: 100%;
  overflow-x: auto;
  scrollbar-width: thin;
}
.ogm-text-entry-slot {
  display: grid;
  place-items: center;
  flex: 0 0 var(--te-slot);
  width: var(--te-slot);
  height: var(--te-slot-height);
  border-radius: 14px;
  background: var(--te-card-gloss), var(--te-card-fill);
  font: 700 min(40px, calc(var(--te-slot) * .8))/1 var(--te-display);
  white-space: pre;
}
/* Centred by its margins, so a row that scrolls still starts at the first letter. */
.ogm-text-entry-slot:first-child { margin-left: auto; }
.ogm-text-entry-slot:last-child { margin-right: auto; }
.ogm-text-entry-slot[data-caret] { box-shadow: inset 0 -4px 0 var(--te-go); }
.ogm-text-entry-grid {
  display: grid;
  grid-template-columns: repeat(var(--te-columns), minmax(0, 1fr));
  gap: 6px;
  width: 100%;
}
.ogm-handheld-text-entry .ogm-text-entry-key {
  display: grid;
  place-items: center;
  height: var(--te-key-height);
  padding: 0;
  border: 0;
  border-radius: var(--ogm-radius-sm, 12px);
  cursor: pointer;
  color: var(--te-ink);
  font: 600 var(--te-type)/1 var(--te-display);
  background: var(--te-card-gloss), var(--te-card-fill);
  -webkit-tap-highlight-color: transparent;
}
.ogm-handheld-text-entry .ogm-text-entry-key[data-gm-text-entry-active],
.ogm-handheld-text-entry .ogm-text-entry-key:focus-visible {
  outline: var(--te-focus-width) solid var(--te-focus);
  outline-offset: 0;
  background: var(--te-card-fill-hi);
}
.ogm-handheld-text-entry .ogm-text-entry-key.ogm-text-entry-done {
  background: var(--te-gloss), var(--te-go);
  color: var(--te-dark);
}
.ogm-text-entry-footer {
  position: absolute;
  inset: auto 0 0;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 22px;
  height: calc(var(--te-footer) + var(--te-safe-bottom));
  padding: 0 var(--te-right) var(--te-safe-bottom) var(--te-left);
  background: linear-gradient(to top, color-mix(in srgb, var(--te-night) 92%, transparent), transparent);
  font: 700 16px/1 var(--te-display);
  color: var(--te-ink-secondary);
}
.ogm-text-entry-hint { display: flex; align-items: center; gap: 8px; }
.ogm-text-entry-start-line { stroke: var(--te-night); }
.ogm-text-entry-status {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
@media (max-width: 700px), (max-height: 500px) {
  .ogm-handheld-text-entry {
    --te-header: 52px;
    --te-footer: 44px;
    --te-pad: 14px;
    --te-type: 20px;
    --te-key-height: 44px;
    --te-slot-width: 50px;
    --te-slot-height: 58px;
    --te-group-gap: 12px;
  }
}
@media (max-width: 480px) {
  .ogm-text-entry-grid { gap: 4px; }
  .ogm-text-entry-footer { gap: 12px; }
}
`;
