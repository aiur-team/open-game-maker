import type { GameCommand } from '@ogm/contracts';

export function deckCommand(overrides: Partial<GameCommand> = {}): GameCommand {
  return {
    job_id: 'j_1',
    ticket: '478',
    title: 'Pick the voices',
    command_id: 'cp_1',
    decision_id: 'd_1',
    version: 3,
    question: 'Which voices should Blobs use?',
    options: [
      {
        id: 'v1',
        label: 'Voice one',
        media: { url: 'https://media.example.test/v1.wav', width: 320, height: 320, duration_ms: 2400 },
      },
      {
        id: 'v2',
        label: 'Voice two',
        media: { url: 'https://media.example.test/v2.wav', width: 320, height: 320, duration_ms: 2400 },
      },
      {
        id: 'v3',
        label: 'Voice three',
        media: { url: 'https://media.example.test/v3.wav', width: 320, height: 320, duration_ms: 2400 },
      },
    ],
    recommend: 'v1',
    blocking: true,
    opened_at: '2026-11-04T10:00:00.000Z',
    ...overrides,
  };
}
