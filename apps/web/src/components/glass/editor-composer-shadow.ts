/* R3 ChatComposer's cbox and crow mapped onto the pinned Aiur element's parts. */
export const editorComposerShadow = `
  .card {
    position: relative;
    gap: 4px;
    padding: var(--ogm-editor-composer-padding);
    color: var(--ogm-ink-ink);
    background: var(--ogm-glass-fill);
    border: 0;
    border-radius: var(--ogm-editor-composer-radius);
    box-shadow: var(--ogm-component-editor-composer-shadow);
    backdrop-filter: var(--ogm-glass-blur);
    -webkit-backdrop-filter: var(--ogm-glass-blur);
  }
  .card::before {
    position: absolute;
    inset: 0;
    content: '';
    padding: 1px;
    border-radius: inherit;
    background: var(--ogm-component-rim);
    pointer-events: none;
    mask: var(--ogm-component-mask-gradient) content-box exclude, var(--ogm-component-mask-gradient);
  }
  .row { align-items: center; gap: 8px; flex-wrap: nowrap; }
  textarea {
    order: 1;
    min-height: var(--_button);
    padding: 0 6px;
    font: var(--ogm-editor-composer-input-font);
    line-height: var(--_button);
    overflow-wrap: break-word;
  }
  textarea::placeholder { color: var(--ogm-component-editor-composer-placeholder); }
  textarea:focus-visible { outline: 2px solid var(--ogm-role-focus); }
  .row > button {
    color: var(--ogm-ink-ink);
    border: 1px solid var(--ogm-component-orb-edge);
    background: var(--ogm-glass-gloss), var(--ogm-component-orb-fill);
    box-shadow: var(--ogm-component-orb-shadow);
    backdrop-filter: var(--ogm-component-orb-blur);
    -webkit-backdrop-filter: var(--ogm-component-orb-blur);
  }
  .row > button[aria-pressed='true'] { animation: none; }
  .row > button svg { width: var(--ogm-orb-icon); height: var(--ogm-orb-icon); }
  .attach svg { stroke-width: 2.2; }
  .cancel svg, .send svg, .voice svg { stroke-width: 2.4; }
  :host(:not([data-editor-sheet])) .attach, .stop { display: none; }
  .wave { order: 2; height: 24px; justify-content: flex-start; padding-inline: 6px; color: var(--ogm-role-chat); }
  .wave i { width: 4px; height: 22px; }
  .wave i:nth-last-child(n + 10) { display: none; }
  .mic { order: 3; }
  .row > .mic[aria-pressed='false'], .row > .send {
    color: var(--ogm-ink-dark);
    background: var(--ogm-glass-gloss), var(--ogm-role-chat);
    box-shadow: inset 0 1px 0 var(--ogm-component-orb-edge), 0 0 18px -2px var(--ogm-role-chat);
  }
  .row > .mic[aria-pressed='true'] {
    background: var(--ogm-glass-gloss), var(--card-fill-hi, var(--ogm-card-fill-hi));
    color: var(--ogm-role-danger);
  }
  .row > .voice {
    order: 4;
    color: var(--ogm-role-agents);
    background: var(--ogm-glass-gloss),
      color-mix(in srgb, var(--ogm-role-agents) 26%, var(--card-fill-hi, var(--ogm-card-fill-hi)));
  }
  .row > .voice[aria-pressed='true'] {
    color: var(--ogm-ink-dark);
    background: var(--ogm-glass-gloss), var(--ogm-role-agents);
    box-shadow: inset 0 1px 0 var(--ogm-component-orb-edge), 0 0 20px -2px var(--ogm-role-agents);
  }
  .send { order: 5; }
  .send:disabled, :host([data-voice-live]) .send { display: none; }
  :host([data-recording]) .row { flex-wrap: wrap; row-gap: 4px; }
  :host([data-recording]) textarea {
    order: -1;
    flex: 0 0 100%;
    min-height: var(--ogm-editor-transcript-height);
    max-height: 110px;
    padding: 8px 10px 2px;
    line-height: 1.4;
  }
  :host([data-voice-live]) :is(textarea, .attach) { display: none; }
  :host([data-voice-live]) .wave { display: flex; color: var(--ogm-role-agents); }
  :host([data-mic-muted]) .wave { color: var(--ogm-ink-muted); }
  @media (prefers-reduced-motion: no-preference) {
    @starting-style {
      .voice:not([hidden]), .send:not(:disabled) { opacity: 0; transform: scale(.5); }
    }
    .voice, .send { transition: opacity .2s, transform .25s, display .25s allow-discrete; }
  }
`;

export const editorDictationIcon =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>';

export const editorMutedIcon =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 10V6a3 3 0 0 0-5.7-1.3M9 9v2a3 3 0 0 0 4.9 2.3M5.5 11a6.5 6.5 0 0 0 10.4 5.2M18.5 11a6.4 6.4 0 0 1-.6 2.7M12 17.5V21M4 4l16 16"/></svg>';

export const editorLiveIcon =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h1M8 8v8M12 5v14M16 8v8M20 12h-1"/></svg>';
