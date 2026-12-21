import type { AgreedScope, ScopeChoices } from '@ogm/contracts';
import { GlassTag } from '../../components/glass';
import { ScopeChat } from '../../features/scope-chat';
import type { AdmissionResult } from '../../features/scope-chat/admit';
import { choiceLabels, scopeChoicesFrom, type ChoiceKey, type NewGameChoices } from './options';

export function talkScopeChoices(
  choices: NewGameChoices,
  camera: string | undefined,
  fonts: NonNullable<ScopeChoices['fonts']>,
  title: string | undefined,
  soundNotes: readonly string[],
): ScopeChoices | undefined {
  const scope = scopeChoicesFrom(choices, camera, Object.keys(fonts).length ? fonts : undefined, title);
  const context = [scope.other, ...soundNotes].filter(Boolean).join('\n');
  if (context.length > 2000) return undefined;
  return { ...scope, ...(context && { other: context }) };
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
  onFinish(input: {
    gameId: string;
    sessionId: string;
    scope: AgreedScope;
    attempt: number;
    start: 'now' | 'at_reset';
    retainDraft(): void;
  }): Promise<AdmissionResult>;
  onSession(sessionId: string): void;
}) {
  const rows = (Object.keys(choices) as ChoiceKey[]).flatMap((key) => {
    const choice = choices[key];
    const labels = key === 'family' && lookLabel ? [lookLabel] : choiceLabels(key, choice);
    if (choice?.other) labels.push(`“${choice.other}”`);
    return labels.length > 0 ? [{ key, labels }] : [];
  });
  if (!scopeChoices) {
    return <p role="alert">Go back and shorten your custom answers to fit everything in the brief.</p>;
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
