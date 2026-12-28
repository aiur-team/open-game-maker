/** ChatComposer.dc.html's icons and its chips (`.chips`, `.chip`). */
const iconsAndChips = `
    button svg { width: 18px; height: 18px; }
    :is(.attach, .cancel) svg { stroke-width: 2.2; }
    :is(.voice, .send) svg { stroke-width: 2.4; }
    .attachments { padding: 4px 4px 0; }
    .chip { gap: 6px; padding: 0 4px 0 10px; }
    .chip button { background: none; color: var(--ogm-ink-muted); }
`;

/** The buttons' motion. Send fades in at its full size and place, so a tap just after a paste or the first letter
 * lands on it. The board's `.vx` (chat.css) grows Send from width 0; that sliver took such taps beside it (#4245). */
const motion = `
@media (prefers-reduced-motion: no-preference) {
  button { transition: background 200ms, box-shadow 200ms; }
  .cancel svg { animation: voice-close-icon 250ms ease; }
  .voice:not([hidden]) { animation: voice-control-enter 250ms ease; }
  .send { animation: send-enter 250ms ease; }
  .send svg { animation: send-icon-enter 250ms ease; }
  @keyframes voice-close-icon { from { transform: none; } }
  @keyframes voice-control-enter {
    from { width: 0; margin-inline-start: -8px; opacity: 0; transform: scale(0.5); }
  }
  @keyframes send-enter { from { opacity: 0; } }
  @keyframes send-icon-enter { from { transform: scale(0.5); } }
}
`;

/** Layout overrides for the pinned upstream composer's shadow DOM. */
export function composerLayout(reading: 'inline' | 'stacked', draftOnly: boolean) {
  return `
    :host { min-width: 0; }
    .card { grid-template-columns: minmax(0, 1fr); gap: 4px; padding: var(--aiur-composer-padding); }
    /* Upstream's flex-end stays: with several lines the buttons keep the bottom corners and the text grows up. */
    .row { gap: 8px; }
    textarea {
      min-width: 0;
      padding: max(0px, calc((var(--_button) - 1.4em) / 2)) 6px;
      font-size: calc(var(--aiur-composer-text-size) * var(--ogm-text-scale, 1));
      font-weight: 600;
      caret-color: var(--aiur-composer-voice-color);
      overflow-wrap: anywhere;
    }
    ${iconsAndChips}
    ${reading === 'inline' ? '.row { flex-wrap: nowrap; }' : ''}
    [part='voice-caption'] { display: none; }
    :host(:not([data-recording])) .card:has(textarea:placeholder-shown):not(:has(.attachments > *)) .send:disabled {
      display: none;
    }
    :host(:is([data-recording], [data-live-call])) .row {
      position: relative;
      flex-wrap: wrap;
      row-gap: 4px;
    }
    :host(:is([data-recording], [data-live-call])) [part='voice-caption'] {
      display: block;
      flex: 0 0 100%;
      align-content: end;
      order: -1;
      min-width: 0;
      min-height: var(--aiur-composer-caption-height);
      max-height: 110px;
      overflow: hidden;
      overflow-wrap: anywhere;
      padding: 8px 10px 2px;
      font-size: calc(var(--aiur-composer-text-size) * var(--ogm-text-scale, 1));
      font-weight: 600;
      line-height: 1.4;
    }
    .voice-caption-interim { color: var(--aiur-composer-interim); }
    [part='voice-caption']::after {
      content: '';
      display: inline-block;
      width: 2px;
      height: 18px;
      margin-inline-start: 2px;
      vertical-align: -3px;
      border-radius: 1px;
      background: var(--aiur-composer-voice-color);
    }
    :host([data-recording]) textarea, :host([data-live-call]) .attach { display: none; }
    /* The spoken words occupy the input well until the creator taps it to type. */
    :host([data-live-call]) textarea {
      position: absolute;
      inset: 0 0 auto;
      width: 100%;
      min-height: var(--aiur-composer-caption-height);
      max-height: 110px;
      padding: 8px 10px 2px;
      opacity: 0;
    }
    :host([data-live-call]) textarea:is(:focus, :not(:placeholder-shown)) {
      position: static;
      order: -1;
      flex: 0 0 100%;
      opacity: 1;
    }
    :host([data-live-call]) .row:has(textarea:is(:focus, :not(:placeholder-shown))) [part='voice-caption'] { display: none; }
    .cancel svg { transform: rotate(45deg); }
    .wave {
      align-self: center;
      height: 24px;
      justify-content: flex-start;
      padding-inline: 6px;
      color: var(--aiur-composer-voice-color);
    }
    .wave i { width: 4px; height: 24px; }
    .wave i:nth-last-child(n + 10) { display: none; }
    :host([data-mic-muted]) .wave i {
      height: 4px;
      background: var(--aiur-composer-muted-wave);
      transform: none !important;
      transition: none;
    }
    .mic, .voice { animation: none; }
    ${motion}
    ${draftOnly ? '.send { display: none !important; }' : '.stop { display: none; }'}
    ${draftOnly ? '.attach { display: none !important; }' : ''}
  `;
}
