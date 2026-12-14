import type { ScopeChoices } from '@ogm/contracts';

/** Preserve font choices when creation moves from the form into an agent's plan. */
export function fontChoiceLines(fonts: ScopeChoices['fonts'], format: (value: string) => string): string[] {
  if (!fonts) return [];
  return (
    [
      ['Title', fonts.title],
      ['Game text', fonts.gameText],
    ] as const
  ).flatMap(([label, choice]) => {
    if (!choice) return [];
    const style = [choice.bold && 'bold', choice.italic && 'italic'].filter(Boolean).join(', ') || 'regular';
    return [`- ${label} font: ${format(choice.assetId)} (${style})`];
  });
}
