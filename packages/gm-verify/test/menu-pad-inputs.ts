/** The controls of `menu-pad-game.ts`, for its module and for the manifest beside its build. */
export const MENU_PAD_INPUTS = {
  actions: { move: 'stick' as const, attack: 'button' as const, confirm: 'button' as const },
  controls: {
    gameplay: {
      layout: 'stick' as const,
      stick: 'move',
      buttons: [{ action: 'attack', icon: 'attack' as const, label: 'Attack', behavior: 'tap' as const }],
    },
    menu: {
      layout: 'dpad' as const,
      stick: 'move',
      buttons: [{ action: 'confirm', icon: 'confirm' as const, label: 'Confirm', behavior: 'tap' as const }],
    },
  },
};
