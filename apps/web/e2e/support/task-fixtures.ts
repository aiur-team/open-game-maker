import { TaskItem, type CreatorCommand } from '@ogm/contracts/browser';

export const taskCommandId = (number: number) => `dec_${number.toString(16).padStart(16, '0')}`;

export function taskItem(command: CreatorCommand) {
  if (!command.ticket) throw new Error('A Task fixture needs a ticket');
  return TaskItem.parse({
    identity: {
      source: 'game',
      daemon: 'fixture',
      repo: 'fixture/games',
      ticket: command.ticket,
      command_id: command.decision_id,
      game_id: command.game_id,
    },
    command,
    game_title: command.game_title,
  });
}

export function linkedRoundTask(input: {
  gameId: string;
  title: string;
  round: { id: string; ticket: string; question: string; postedAt: string };
  commandNumber: number;
  origin: string;
}) {
  const id = taskCommandId(input.commandNumber);
  return taskItem({
    game_id: input.gameId,
    game_title: input.title,
    job_id: null,
    ticket: input.round.ticket,
    title: input.round.question,
    question: input.round.question,
    command_id: id,
    decision_id: id,
    review_round_id: input.round.id,
    version: 1,
    options: ['approved', 'needs_work'].map((option) => ({
      id: option,
      label: option === 'approved' ? 'Looks good' : 'Needs changes',
      media: { url: `${input.origin}/qa-media/still.png`, kind: 'image' as const, width: 100, height: 100 },
    })),
    blocking: false,
    opened_at: input.round.postedAt,
  });
}

const reviewMediaFiles = [
  { file: 'still.png', mime: 'image/png', kind: 'image' },
  { file: 'clip.mp4', mime: 'video/mp4', kind: 'video' },
  { file: 'sound.mp3', mime: 'audio/mpeg', kind: 'audio' },
] as const;

function choiceCommand(gameId: string, origin: string): CreatorCommand {
  const id = taskCommandId(203);
  return {
    game_id: gameId,
    game_title: 'Moon Vault',
    job_id: null,
    ticket: '43',
    title: 'Choose',
    command_id: id,
    decision_id: id,
    version: 1,
    question: 'Which?',
    options: ['A', 'B', 'C'].map((label, index) => ({
      id: label.toLowerCase(),
      label,
      media: {
        url: `${origin}/qa-media/${reviewMediaFiles[index]!.file}`,
        kind: reviewMediaFiles[index]!.kind,
        width: 100,
        height: 100,
      },
    })),
    blocking: true,
    opened_at: '2026-11-13T00:00:00Z',
  };
}

export async function installReviewTaskFixtures(page: import('@playwright/test').Page, gameId: string) {
  const { resolve } = await import('node:path');
  const directory = resolve(import.meta.dirname, '../../../../packages/gm-cli/qa/review-e2e');
  for (const { file, mime } of reviewMediaFiles)
    await page.route(`**/qa-media/${file}`, (route) =>
      route.fulfill({ path: resolve(directory, file), contentType: mime }),
    );
  await page.route(/\/api\/v1\/me\/commands(?:\?.*)?$/, (route) =>
    route.fulfill({ json: { commands: [choiceCommand(gameId, new URL(route.request().url()).origin)], sessions: [] } }),
  );
  await page.route(/\/api\/v1\/me\/tasks$/, (route) => {
    const origin = new URL(route.request().url()).origin;
    return route.fulfill({
      json: {
        tasks: [
          linkedRoundTask({
            gameId,
            title: 'Moon Vault',
            commandNumber: 201,
            origin,
            round: { id: 'r1', ticket: '41', question: 'Review?', postedAt: '2026-11-13T00:00:00.000Z' },
          }),
          linkedRoundTask({
            gameId,
            title: 'Moon Vault',
            commandNumber: 202,
            origin,
            round: { id: 'r2', ticket: '42', question: 'Missing?', postedAt: '2026-11-13T00:00:00.000Z' },
          }),
          taskItem(choiceCommand(gameId, origin)),
        ],
        incomplete: false,
      },
    });
  });
  await page.route(/\/api\/v1\/games\/[^/]+\/review-rounds\?/, (route) =>
    route.fulfill({
      json: {
        rounds: [
          {
            id: 'r1',
            ticket: '41',
            question: 'Review?',
            media: [
              { kind: 'still', url: '/qa-media/still.png', role: 'target' },
              { kind: 'still', url: '/qa-media/still.png' },
              { kind: 'clip', url: '/qa-media/clip.mp4' },
              { kind: 'audio', url: '/qa-media/sound.mp3' },
            ],
          },
          { id: 'r2', ticket: '42', question: 'Missing?', media: [] },
        ],
      },
    }),
  );
  await page.route(/\/api\/v1\/games\/[^/]+\/previews$/, (route) => route.fulfill({ json: { previews: [] } }));
}
