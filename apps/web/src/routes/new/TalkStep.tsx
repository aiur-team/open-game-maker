import { ScopeChoices } from '@ogm/contracts/browser';
import { GlassTag } from '../../components/glass';
import { ScopeChat } from '../../features/scope-chat';
import type { FinishNewGame } from './useNewGameFinish';
import { choiceLabels, scopeChoicesFrom, type ChoiceKey, type NewGameChoices } from './options';

export function talkScopeChoices(
  choices: NewGameChoices,
  camera: string | undefined,
  fonts: NonNullable<ScopeChoices['fonts']>,
  title: string | undefined,
  assetPreferences: NonNullable<ScopeChoices['assetPreferences']>,
): ScopeChoices | undefined {
  const scope = scopeChoicesFrom(choices, camera, Object.keys(fonts).length ? fonts : undefined, title);
  const result = ScopeChoices.safeParse({ ...scope, ...(assetPreferences.length ? { assetPreferences } : {}) });
  return result.success ? result.data : undefined;
}

export function TalkStep({
  choices,
  scopeChoices,
  lookLabel,
  canAnswerCommands,
  onFinish,
  onSession,
}: {
  choices: NewGameChoices;
  scopeChoices?: ScopeChoices;
  lookLabel?: string;
  canAnswerCommands: boolean;
  onFinish: FinishNewGame;
  onSession(sessionId: string): void;
}) {
  const rows = (Object.keys(choices) as ChoiceKey[]).flatMap((key) => {
    const choice = choices[key];
    const labels = key === 'family' && lookLabel ? [lookLabel] : choiceLabels(key, choice);
    if (choice?.other && !labels.includes(choice.other)) labels.push(`“${choice.other}”`);
    return labels.length > 0 ? [{ key, labels }] : [];
  });
  if (scopeChoices?.fonts?.gameText?.family) rows.push({ key: 'family', labels: [scopeChoices.fonts.gameText.family] });
  if (!scopeChoices) {
    return (
      <p role="alert">
        Go back and shorten your custom answers or clear some asset picks to fit everything in the brief.
      </p>
    );
  }
  return (
    <>
      {rows.length > 0 ? (
        <div className="talk-picks" role="group" aria-label="Your picks">
          {rows.flatMap((row) => row.labels.map((label) => <GlassTag key={`${row.key}-${label}`}>{label}</GlassTag>))}
        </div>
      ) : null}
      <ScopeChat
        gameId="new-draft"
        choices={scopeChoices}
        canAnswerCommands={canAnswerCommands}
        onFinish={onFinish}
        onSession={onSession}
      />
    </>
  );
}
