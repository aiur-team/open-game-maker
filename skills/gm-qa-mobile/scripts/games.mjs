// What `run` needs to know about a game. A game that is not listed gets the control walk only, from its own start.
/** The app's own text entry, for games that ask through `host.textEntry`. */
const appBox = {
  inGame: false,
  box: `document.querySelector('dialog[open] input')`,
  // The game is shown again once the app has handed the text over.
  taken: `!document.querySelector('dialog[open] input')`,
};

export const games = {
  'goblin-cellar': {
    controls: 'chest/cleared',
    text: {
      ...appBox,
      scenario: 'run-over',
      typo: { type: 'kwv', deletes: 2, retype: 'ev', gives: 'KEV' },
      suggestion: { type: 'kwv', tap: 'KEV' },
    },
  },
  restorebound: {
    controls: 'town-art',
    text: {
      inGame: true,
      // From the title to the first of the four names. This starts a new game over the QA account's save.
      reach: async ({ evaluate, control, tap, stick, until }) => {
        await until(() => evaluate(`typeof state === 'object' && document.body.dataset.naming !== undefined`, true));
        if (await evaluate(`!document.getElementById('startgate').hidden`, true)) tap(await control('confirm'));
        await until(() => evaluate(`document.getElementById('startgate').hidden`, true));
        if ((await evaluate('document.body.dataset.naming', true)) === '1') return;
        await stick('right', 1000);
        tap(await control('confirm'));
        await until(() => evaluate(`document.body.dataset.naming === '1'`, true));
      },
      box: `document.getElementById('name-field')`,
      typo: { type: 'mkke', deletes: 3, retype: 'ike', gives: 'Mike' },
      suggestion: { type: 'jhon', tap: 'John' },
      taken: `state.name === 'John'`,
    },
  },
};
