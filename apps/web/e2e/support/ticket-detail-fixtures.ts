import { readFileSync } from 'node:fs';

/** The ticket detail spec's game, media and ticket fixtures, kept apart so the spec stays within its size allowance. */
export const gameId = 'g_87300000-0000-4000-8000-000000000001';
export const MP4 = readFileSync(new URL('../fixtures/tiny.mp4', import.meta.url));
export const STILL = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270" viewBox="0 0 480 270">
  <rect width="480" height="270" fill="#3c3836"/><ellipse cx="240" cy="190" rx="150" ry="46" fill="#689d6a"/>
</svg>`;
export const detail = (ticket: string, running: boolean) => ({
  ticket,
  title: running ? 'Forest backdrop' : 'Blob trailer',
  status: running ? 'working' : 'done',
  phase: running ? 'work' : null,
  running,
  activity: running ? 'Capturing stills' : null,
  summary: running
    ? 'Painting the forest behind the blobs; the first stills are in.'
    : 'The trailer loops now and shipped after your second look.',
  issueUrl: `https://github.com/owner/blobs/issues/${ticket}`,
  pr: running ? null : { number: 66, url: 'https://github.com/owner/blobs/pull/66', state: 'merged', ci: 'passed' },
  mediaPending: 0,
  media: [
    {
      id: 's',
      kind: 'image',
      blobId: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      caption: 'Forest still',
    },
    {
      id: 'c',
      kind: 'video',
      blobId: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      caption: 'Opening cut',
    },
    {
      id: 'a',
      kind: 'audio',
      blobId: 'sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
      caption: null,
    },
  ],
  timeline: [
    { at: '2026-11-17T09:00:00Z', kind: 'round_started', label: 'Round 1 started', quote: null },
    { at: '2026-11-17T10:00:00Z', kind: 'creator_verdict', label: 'Needs changes', quote: 'make it loop' },
    ...(running ? [] : [{ at: '2026-11-17T12:00:00Z', kind: 'pr_merged', label: null, quote: null }]),
  ],
});
