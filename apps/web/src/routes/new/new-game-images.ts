import type { AssetBrowserItem } from '../../components/glass/asset-browser/types';
import { useKept } from '../../features/scope-chat/wizard-memory';
import { useRenamedLogo } from './useRenamedLogo';
import { useNewGameLogo, type LogoContext, type LogoImage, type LogoLook, type LogoSelection } from './new-game-logo';
import { audioDirectionFrom, choiceLabels, type NewGameChoices } from './options';

const text = (values: (string | undefined)[]) => values.filter(Boolean).join(', ').slice(0, 200) || undefined;

/** Kevin, 2026-12-20: "The prompt carries everything chosen so far". The API sends asset pictures only with rights. */
export function newGameLogoLook(choices: NewGameChoices, assetPicks: readonly AssetBrowserItem[]): LogoLook {
  const sound = audioDirectionFrom(choices);
  const context: LogoContext = {
    genre: text([...choiceLabels('genre', choices.genre), choices.genre?.other]),
    world: text([...choiceLabels('world', choices.world), choices.world?.other]),
    players: text(choiceLabels('players', choices.players)),
    sound: text([sound?.style, sound?.mood, sound?.other]),
    assets: assetPicks.slice(0, 12).map(({ id, name }) => ({ id, name: name.slice(0, 120) })),
  };
  return {
    lookId: choices.family?.picks[0],
    vibe: text([choices.family?.other, choiceLabels('vibe', choices.vibe)[0] ?? choices.vibe?.other]),
    context,
  };
}

/**
 * Kevin, 2026-12-20: one step with a Logo tab and a Background tab, each its own conversation. A background is drawn
 * for the logo on screen when it is sent, and is saved as its own layer under the logo.
 */
export function useNewGameImages(enabled: boolean, title: string, look: LogoLook) {
  const logo = useNewGameLogo(enabled, title, look);
  const background = useNewGameLogo(enabled, title, { ...look, kind: 'background' });
  const renamed = useRenamedLogo(enabled, look, logo);
  const [chosenBackground, setChosenBackground] = useKept<string | undefined>('chosenBackground', undefined);
  const layer = logo.selected && { requestId: logo.selected.requestId, index: logo.selected.index };
  return {
    ...logo,
    /** What the creator made, for the card at the end: the background only once it was taken. */
    art: {
      logo: logo.selected?.url,
      background: background.turns.find(({ batch }) => batch && batch.id === chosenBackground)?.batch?.options[0]?.url,
    },
    renamed: renamed.offer,
    background: {
      ...background,
      send: (value: string, image?: LogoImage) => background.send(value, image, layer),
      confirm: (action: 'skip' | 'next') =>
        setChosenBackground(action === 'next' ? background.selected?.requestId : undefined),
    },
    finishSelection: async (agreedTitle: string): Promise<LogoSelection> => {
      const selection = renamed.selection(agreedTitle) ?? (await logo.finishSelection(agreedTitle));
      return chosenBackground ? { ...selection, background: chosenBackground } : selection;
    },
  };
}

export type NewGameImages = ReturnType<typeof useNewGameImages>;
export type ImageThread = NewGameImages['background'];
