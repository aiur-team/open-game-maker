import { ScopeChoices } from '@ogm/contracts/browser';
import { GlassTag } from '../../components/glass';
import { ScopeChat } from '../../features/scope-chat';
import { choiceLabels, scopeChoicesFrom, type ChoiceKey, type NewGameChoices } from './options';
import type { FinishNewGame } from './useNewGameFinish';

export function TalkStep({
  choices,
  fonts,
  lookLabel,
  camera,
  canAnswerCommands,
  title,
  assetPreferences,
  onFinish,
  onSession,
}: {
  choices: NewGameChoices;
  fonts: NonNullable<ScopeChoices['fonts']>;
  lookLabel?: string;
  camera?: string;
  canAnswerCommands: boolean;
  title?: string;
  assetPreferences: NonNullable<ScopeChoices['assetPreferences']>;
  onFinish: FinishNewGame;
  onSession(sessionId: string): void;
}) {
  const rows = (Object.keys(choices) as ChoiceKey[]).flatMap((key) => {
    const choice = choices[key];
    const labels = key === 'family' && lookLabel ? [lookLabel] : choiceLabels(key, choice);
    if (choice?.other && !labels.includes(choice.other)) labels.push(`“${choice.other}”`);
    return labels.length > 0 ? [{ key, labels }] : [];
  });
  if (fonts.gameText?.family) rows.push({ key: 'family', labels: [fonts.gameText.family] });
  const scopeChoices = scopeChoicesFrom(choices, camera, Object.keys(fonts).length ? fonts : undefined, title);
  const context = scopeChoices.other ?? '';
  if (!ScopeChoices.shape.assetPreferences.safeParse(assetPreferences).success)
    return <p role="alert">Go back and clear some asset picks or shorten their notes.</p>;
  if (context.length > 2000)
    return <p role="alert">Go back and shorten your custom answers to fit everything in the brief.</p>;
  return (
    <>
      {rows.length > 0 && (
        <div className="talk-picks" role="group" aria-label="Your picks">
          {rows.flatMap((row) => row.labels.map((label) => <GlassTag key={`${row.key}-${label}`}>{label}</GlassTag>))}
        </div>
      )}
      <ScopeChat
        gameId="new-draft"
        choices={{
          ...scopeChoices,
          ...(context && { other: context }),
          ...(assetPreferences.length ? { assetPreferences } : {}),
        }}
        canAnswerCommands={canAnswerCommands}
        onFinish={onFinish}
        onSession={onSession}
      />
    </>
  );
}
