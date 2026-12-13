# New Game canvas comparisons

The first panel is the released artboard from canvas `1797066771-e729` at
`af962e010dac2c9d02e6b68c4a7ccc63da078017`. The second panel is the app at implementation commit `49d0af2b1`, at the
same viewport in headless Chromium. The third shows the absolute RGB differences. The app used the real route components
with controlled catalogue, account and draft responses to reproduce each state. [Approved export][export]

| Viewport | Artboards |
| --- | --- |
| 390 × 844 | [Genre](NgGenre-390x844.png), [Vibe](NgVibe-390x844.png), [Look](NgLook-390x844.png), [World](NgWorld-390x844.png), [Players](NgPlayers-390x844.png) |
| 390 × 844 | [Adjust](NgAdjust-390x844.png), [Packs](NgAdjustPacks-390x844.png), [Summary](NgSummary-390x844.png) |
| 390 × 844 | [Fonts](NgFonts-390x844.png), [Search](NgFontsSearch-390x844.png), [Filter](NgFontsFilter-390x844.png), [Picked](NgFontsPicked-390x844.png), [Interview](NewGameChat-390x844.png) |
| 844 × 390 | [Adjust](NgAdjustLandscape-844x390.png), [Fonts](NgFontsLandscape-844x390.png) |
| 1440 × 900 | [Adjust](NgAdjustDesktop-1440x900.png), [Fonts](NgFontsDesktop-1440x900.png) |

## Remaining differences

- **Glass.** Buttons and surfaces use production's glossy rim and tokens, per Kevin's pick. The header reflects the
  released eleven-step sequence even on artboards with an older dot count. Sound still leads to the interview while
  [#2590][logo] delivers the Logo step.
- **Genre.** The older capture records the R5 wizard frame. The app now uses the approved capacity treatment and
  controls from [#2551][genre], covered by the registered [Genre parity check][genre-parity].
- **Look.** The illustrated cards show catalogue art and usage counts, and open the actual set and camera selection.
  The app follows `ai-asset-controls` for the AI-generated toggle shown on the artboard.
- **Assets and Summary.** The four Adjust and Packs sheets show the legacy picker before the shared Asset Browser
  landed. The Assets step now uses the approved ABNewGame artboard from [#2538][assets]. Summary counts come from the
  catalogue. [Shared Asset Browser evidence][asset-evidence]
- **Fonts.** The preview title, subtitle, available fonts, and style controls reflect the creator's picks and available
  typefaces. The selected font changes the sample immediately.
- **Interview.** The transcript and suggested replies come from the draft. The shared composer supplies the live
  dictation, attachment, and voice states. Earlier voice messages are stored in the draft as text.

[export]: https://github.com/its-everdred/open-game-maker/pull/2716
[genre]: https://github.com/its-everdred/open-game-maker/issues/2551
[genre-parity]: ../../../apps/web/design-parity/screens.json
[assets]: https://github.com/its-everdred/open-game-maker/issues/2538
[asset-evidence]: ../asset-browser-2538/README.md
[logo]: https://github.com/its-everdred/open-game-maker/issues/2590
