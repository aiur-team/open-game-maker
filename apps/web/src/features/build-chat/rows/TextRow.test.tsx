import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import type { StreamedChatMessage } from '../stream';
import { TextRow } from './TextRow';

afterEach(cleanup);

it('shows image attachments as thumbnails and keeps the log file as a separate link', () => {
  const hash = (ch: string) => `sha256:${ch.repeat(64)}`;
  const message: StreamedChatMessage = {
    id: 'm_00000000-0000-4000-8000-000000000001',
    job_id: 'j_00000000-0000-4000-8000-000000000001',
    at: '2026-12-24T00:00:00.000Z',
    actor: 'creator',
    kind: 'text',
    text: 'Endless walk after the café shift',
    attachments: [
      {
        id: 'a_00000000-0000-4000-8000-000000000001',
        kind: 'image',
        name: 'report-1-10s-ago.webp',
        mime: 'image/webp',
        bytes: 1200,
        blob_id: hash('1'),
      },
      {
        id: 'a_00000000-0000-4000-8000-000000000002',
        kind: 'image',
        name: 'report-2-6s-ago.webp',
        mime: 'image/webp',
        bytes: 1200,
        blob_id: hash('2'),
      },
      {
        id: 'a_00000000-0000-4000-8000-000000000003',
        kind: 'image',
        name: 'report-3-3s-ago.webp',
        mime: 'image/webp',
        bytes: 1200,
        blob_id: hash('3'),
      },
      {
        id: 'a_00000000-0000-4000-8000-000000000004',
        kind: 'image',
        name: 'report-4-now.webp',
        mime: 'image/webp',
        bytes: 1200,
        blob_id: hash('4'),
      },
      {
        id: 'a_00000000-0000-4000-8000-000000000005',
        kind: 'text',
        name: 'bug-report-log.txt',
        mime: 'text/plain',
        bytes: 420,
        blob_id: hash('5'),
      },
    ],
  };

  render(<TextRow message={message} />);

  expect(screen.getByText('Endless walk after the café shift')).toBeVisible();
  const images = screen.getAllByRole('img');
  expect(images).toHaveLength(4);
  expect(images.map((img) => img.getAttribute('src'))).toEqual([
    `/blobs/sha256/${'1'.repeat(64)}`,
    `/blobs/sha256/${'2'.repeat(64)}`,
    `/blobs/sha256/${'3'.repeat(64)}`,
    `/blobs/sha256/${'4'.repeat(64)}`,
  ]);
  const log = screen.getByRole('link', { name: 'bug-report-log.txt' });
  expect(log).toHaveAttribute('href', `/blobs/sha256/${'5'.repeat(64)}`);
});
