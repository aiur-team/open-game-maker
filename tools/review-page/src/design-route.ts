import type { Run, Source } from './sources.ts';

/** Return a screen without an approved design source for the Executor's design pass. */
export function routeMissingDesign(source: Source, ticket: number, decide: string, run: Run): void {
  if (!Number.isSafeInteger(ticket) || ticket < 1) throw new Error('Invalid design ticket');
  const result = JSON.parse(
    run(
      source.gh ?? 'gh',
      ['issue', 'view', String(ticket), '--repo', source.repository, '--json', 'labels'],
      source.checkout,
    ),
  ) as { labels: { name: string }[] };
  const labels = result.labels.map((label) => label.name);
  const args = ['issue', 'edit', String(ticket), '--repo', source.repository];
  if (!labels.includes('role:design')) args.push('--add-label', 'role:design');
  if (labels.includes('design:approved')) args.push('--remove-label', 'design:approved');
  if (args.length > 5) run(source.gh ?? 'gh', args, source.checkout);
  run(
    decide,
    [
      source.decideRepo,
      String(ticket),
      'No design source is recorded for this screen; complete the design pass before the round.',
    ],
    source.checkout,
  );
}
