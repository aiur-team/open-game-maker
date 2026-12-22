import type { ScopeChoices } from '@ogm/contracts';

/** Preserve font choices when creation moves from the form into an agent's plan. */
export function fontChoiceLines(fonts: ScopeChoices['fonts'], format: (value: string) => string): string[] {
  const choice = fonts?.gameText;
  if (!choice)
    return [
      '- Game text font: Use the game text font in the agreed plan, or choose one fitting font readable at phone size and record it there.',
    ];
  const style = [choice.bold && 'bold', choice.italic && 'italic'].filter(Boolean).join(', ') || 'regular';
  const name = choice.family ? `${format(choice.family)} [${format(choice.assetId)}]` : format(choice.assetId);
  return [`- Game text font: ${name} (${style})`];
}
