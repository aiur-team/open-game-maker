// PlayerName and PlayerName640, drawn in docs/design/ux-canvas/project/Player.dc.html (view "name"), on the shared Glass
// palette. Kevin, 2026-12-22 (#3833): one field in place of the slots, and the keys pinned to the bottom. `data-input`
// names what the player used last; without a controller it is the app's sign-in card (Kevin, 2026-12-23).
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
  --te-rim: var(--ogm-component-rim, inset 0 8.4px 0.9px -7.75px rgba(255, 255, 255, 0.72), inset 0 4px 2px -2.6px rgba(255, 255, 255, 0.27), inset 0 -7.5px 0.7px -6.7px rgba(255, 255, 255, 0.31), inset 0 -4.1px 2.8px -2.65px rgba(255, 255, 255, 0.27), inset 2.85px 0 0.7px -2px rgba(0, 0, 0, 0.24), inset -2.85px 0 0.7px -2px rgba(0, 0, 0, 0.24), inset 0 6px 4px -4.5px rgba(255, 255, 255, 0.12), inset 0 -5px 3px -4px rgba(255, 255, 255, 0.06));
  --te-card-fill: rgba(14, 13, 20, .3);
  --te-card-fill-hi: rgba(14, 13, 20, .42);
  --te-header: 60px;
  --te-footer: 50px;
  --te-pad: 18px;
  --te-type: 24px;
  --te-key-height: 54px;
  --te-slot-width: 58px;
  --te-slot-height: 66px;
  --te-letter: 40px;
  --te-letter-pad: 18px;
  --te-group-gap: 16px;
  /* The board's own width inside its padding. A wider screen keeps that column. */
  --te-column: 716px;
  --te-safe-bottom: env(safe-area-inset-bottom, 0px);
  --te-top: env(safe-area-inset-top, 0px);
  --te-left: max(var(--te-pad), env(safe-area-inset-left, 0px), calc((100vw - var(--te-column)) / 2));
  --te-right: max(var(--te-pad), env(safe-area-inset-right, 0px), calc((100vw - var(--te-column)) / 2));
  box-sizing: border-box;
  container: ogm-text-entry / size;
  position: fixed;
  /* A phone's keyboard covers part of the page. The host names the part that is left. The app's home-screen page can
     end above the screen's edge: --screen-h is the whole screen then. */
  inset: var(--te-screen-top, 0px) 0 auto;
  width: 100%;
  height: var(--te-screen-height, var(--screen-h, 100%));
  max-width: none;
  max-height: none;
  overflow: hidden;
  margin: 0;
  padding: 0;
  border: 0;
  background: var(--te-night);
  color: var(--te-ink);
  color-scheme: dark;
  touch-action: manipulation;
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
  inset: var(--te-top) var(--te-right) auto var(--te-left);
  height: var(--te-header);
  margin: 0;
  display: flex;
  align-items: center;
  font: 600 var(--te-type)/1.2 var(--te-display);
}
.ogm-text-entry-title span {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}
.ogm-text-entry-body {
  position: absolute;
  inset: calc(var(--te-top) + var(--te-header)) 0 calc(var(--te-footer) + var(--te-safe-bottom));
  overflow: auto;
  overscroll-behavior: contain;
  padding-inline: var(--te-left) var(--te-right);
}
/* The keys keep to the bottom, and the field has the middle of the room above them. Only keys that don't fit scroll. */
.ogm-text-entry-content {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--te-group-gap);
  height: 100%;
  padding-bottom: 16px;
}
/* As wide as the board's slots, for as many letters as fit. */
.ogm-text-entry-field {
  position: relative;
  flex: none;
  width: clamp(min(160px, 100%), calc(var(--te-slots) * (var(--te-slot-width) + 10px) - 10px), 100%);
  height: var(--te-slot-height);
  margin-block: auto;
  border-radius: 14px;
  background: var(--te-card-fill);
  font: 700 var(--te-letter)/1 var(--te-display);
}
.ogm-handheld-text-entry .ogm-text-entry-input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  padding: 0 var(--te-letter-pad);
  border: 0;
  border-radius: inherit;
  outline: 0;
  background: none;
  color: inherit;
  caret-color: var(--te-go);
  font: inherit;
  text-align: left;
  appearance: none;
}
.ogm-text-entry-input::selection { background: var(--te-focus); color: var(--te-dark); }
/* The same text with a caret of our own, for as long as the field itself shows none: a controller types through the keys,
   and a phone's keyboard comes with a tap. The end of a long text stays in view. */
.ogm-text-entry-echo {
  position: absolute;
  inset: 0 var(--te-letter-pad);
  display: none;
  justify-content: flex-end;
  overflow: hidden;
  pointer-events: none;
  white-space: pre;
}
.ogm-text-entry-echo span { display: flex; flex: none; align-items: center; margin-right: auto; }
.ogm-text-entry-echo s { max-width: 2ch; overflow: hidden; opacity: 0.35; text-decoration: none; }
.ogm-text-entry-echo i { flex: none; width: 4px; height: 1em; margin-inline: 2px; border-radius: 2px; background: var(--te-go); }
.ogm-text-entry-echo[data-full] i { visibility: hidden; }
.ogm-text-entry-letters .ogm-text-entry-echo,
[data-waiting] .ogm-text-entry-echo,
[data-composing] .ogm-text-entry-echo { display: flex; }
.ogm-text-entry-letters .ogm-text-entry-input,
.ogm-handheld-text-entry [data-waiting] .ogm-text-entry-input,
.ogm-handheld-text-entry [data-composing] .ogm-text-entry-input { color: transparent; caret-color: transparent; }
.ogm-text-entry-typing .ogm-text-entry-echo[data-full] i { visibility: visible; }
[data-waiting] .ogm-text-entry-echo i { animation: ogm-text-entry-caret 1.1s step-end infinite; }
@keyframes ogm-text-entry-caret { 50% { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { [data-waiting] .ogm-text-entry-echo i { animation: none; } }
.ogm-text-entry-grid {
  display: grid;
  grid-template-columns: repeat(var(--te-columns), minmax(0, 1fr));
  /* A page of few symbols keeps the height of the letters. */
  --te-row: var(--te-key-height);
  grid-template-rows: repeat(var(--te-rows), var(--te-row));
  gap: 6px;
  /* Room for the ring around the outer keys. */
  width: calc(100% + 2 * var(--te-focus-width));
  min-height: 0;
  margin: calc(-1 * var(--te-focus-width));
  padding: var(--te-focus-width);
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}
.ogm-handheld-text-entry .ogm-text-entry-key {
  display: grid;
  place-items: center;
  height: var(--te-row);
  padding: 0;
  border: 0;
  border-radius: var(--ogm-radius-sm, 12px);
  cursor: pointer;
  color: var(--te-ink);
  font: 600 var(--te-type)/1 var(--te-display);
  background: var(--te-card-fill);
  -webkit-tap-highlight-color: transparent;
}
.ogm-handheld-text-entry .ogm-text-entry-key[hidden] { display: none; }
.ogm-text-entry-field:focus-within,
.ogm-text-entry-field[data-waiting],
.ogm-text-entry-cancel:focus-visible,
.ogm-handheld-text-entry .ogm-text-entry-key[data-gm-text-entry-active],
.ogm-handheld-text-entry .ogm-text-entry-key:focus-visible {
  outline: var(--te-focus-width) solid var(--te-focus);
  outline-offset: 0;
  background: var(--te-card-fill-hi);
}
.ogm-handheld-text-entry .ogm-text-entry-key.ogm-text-entry-done {
  background: var(--te-go);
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
.ogm-text-entry-cancel {
  position: absolute;
  top: calc(var(--te-top) + (var(--te-header) - 40px) / 2);
  right: var(--te-right);
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 50%;
  cursor: pointer;
  background: var(--ogm-component-button-fill, rgba(57, 54, 67, .5));
  color: var(--te-ink);
  -webkit-tap-highlight-color: transparent;
}
.ogm-text-entry-letters .ogm-text-entry-cancel { display: none; }
/* The board's green line under the slot that takes the next letter. */
.ogm-text-entry-letters .ogm-text-entry-field { box-shadow: inset 0 -4px 0 var(--te-go); }
/* Without a controller this is the app's own form: the sign-in card of SignIn.dc.html, with the flat field that Kevin
   chose for every box (2026-12-22, #4005). */
.ogm-text-entry-card { display: contents; }
.ogm-text-entry-typing {
  --te-letter-pad: 16px;
  --te-safe-x: calc(env(safe-area-inset-left, 0px) + env(safe-area-inset-right, 0px));
}
.ogm-text-entry-typing .ogm-text-entry-glows,
.ogm-text-entry-typing .ogm-text-entry-footer,
.ogm-text-entry-typing .ogm-text-entry-key { display: none; }
.ogm-text-entry-typing .ogm-text-entry-card {
  position: absolute;
  inset: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 28px 12px;
  align-items: start;
  width: min(100% - 32px - var(--te-safe-x), 32rem);
  height: fit-content;
  margin: auto;
  padding: clamp(24px, 6vw, 48px);
  border-radius: var(--ogm-radius-lg, 20px);
  background: var(--ogm-glass-fill-strong, rgba(30, 27, 40, .88));
  box-shadow: 0 18px 44px rgba(0, 0, 0, .32);
}
.ogm-text-entry-typing .ogm-text-entry-card::before {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  pointer-events: none;
  box-shadow: var(--te-rim);
}
.ogm-text-entry-cancel::after,
.ogm-text-entry-typing .ogm-text-entry-key.ogm-text-entry-done::after {
  content: '';
  position: absolute;
  inset: -1px;
  border-radius: inherit;
  pointer-events: none;
  box-shadow: var(--te-rim);
}
.ogm-text-entry-typing .ogm-text-entry-title {
  position: static;
  height: auto;
  min-height: 40px;
  font: 700 clamp(32px, 8vw, 48px)/1.05 var(--te-display);
}
.ogm-text-entry-typing .ogm-text-entry-cancel { position: relative; inset: auto; grid-area: 1 / 2; }
.ogm-text-entry-typing .ogm-text-entry-body {
  position: static;
  grid-column: 1 / -1;
  overflow: visible;
  padding: 0;
}
.ogm-text-entry-typing .ogm-text-entry-content { gap: 12px; height: auto; padding: 0; }
.ogm-text-entry-typing .ogm-text-entry-field {
  width: 100%;
  height: 52px;
  margin: 0;
  border: 1px solid var(--ogm-ink-rule, rgba(242, 234, 214, .14));
  border-radius: var(--ogm-radius-md, 16px);
  background: var(--ogm-component-field-fill, rgba(15, 14, 22, .45));
  font: 600 16px/1 var(--ogm-font-body, Nunito, system-ui, sans-serif);
}
.ogm-text-entry-typing .ogm-text-entry-echo i { width: 2px; }
.ogm-text-entry-typing .ogm-text-entry-grid { display: contents; }
.ogm-text-entry-word { display: none; }
.ogm-text-entry-typing .ogm-text-entry-key.ogm-text-entry-done {
  display: grid;
  flex: none;
  width: 100%;
  height: 68px;
  padding: 0 32px;
  position: relative;
  border: 1px solid transparent;
  border-radius: var(--ogm-radius-pill, 999px);
  box-shadow: 0 12px 30px -10px var(--te-go);
  font: 600 24px/1 var(--te-display);
}
.ogm-text-entry-typing .ogm-text-entry-done svg { display: none; }
.ogm-text-entry-typing .ogm-text-entry-word { display: inline; }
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
  .ogm-handheld-text-entry { --te-letter: 32px; --te-letter-pad: 14px; }
  .ogm-text-entry-grid { gap: 4px; }
  .ogm-text-entry-footer { gap: 12px; }
}
/* On a phone held sideways, a keyboard with a row of digits still fits without scrolling. */
@media (max-height: 440px) {
  .ogm-text-entry-letters .ogm-text-entry-grid {
    --te-row: clamp(30px, calc((100cqh - 194px) / var(--te-rows) - 6px), var(--te-key-height));
  }
}
/* A phone's keyboard can leave little room above it: then the field and Done share a row, and at last everything does. */
@container ogm-text-entry (max-height: 340px) {
  .ogm-text-entry-typing .ogm-text-entry-card { gap: 4px 12px; width: min(100% - 28px - var(--te-safe-x), 560px); padding: 8px 14px; }
  .ogm-text-entry-typing .ogm-text-entry-title { align-items: center; font-size: 20px; }
  .ogm-text-entry-typing .ogm-text-entry-content { flex-direction: row; }
  .ogm-text-entry-typing .ogm-text-entry-field { flex: 1; min-width: 0; }
  .ogm-text-entry-typing .ogm-text-entry-key.ogm-text-entry-done { width: auto; height: 52px; padding: 0 22px; font-size: 18px; }
}
@container ogm-text-entry (max-height: 125px) {
  .ogm-text-entry-typing .ogm-text-entry-card {
    grid-template-columns: minmax(0, 24cqw) minmax(0, 1fr) auto;
    align-items: center;
    width: min(100% - 28px - var(--te-safe-x), 760px);
  }
  .ogm-text-entry-typing .ogm-text-entry-body { grid-area: 1 / 2; }
  .ogm-text-entry-typing .ogm-text-entry-cancel { grid-area: 1 / 3; }
}
`;
