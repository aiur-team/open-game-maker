import { describe, expect, it } from 'vitest';
import { CommandRequestPayload } from '../src/chat.js';
import { publishedPlayLink } from '../src/published-play-link.js';

describe('published play links', () => {
  it('accepts build routes and rejects ordinary pages and credential-bearing links in job payloads', () => {
    const payload = {
      command_id: 'cp_01ARZ3NDEKTSV4RRFFQ69G5FAV',
      question: 'How?',
      options: [
        { id: 'a', label: 'A' },
        { id: 'b', label: 'B' },
      ],
      blocking: true,
    };
    for (const url of [
      'https://example.test/play/demo',
      'https://example.test/live/demo/12?scenario=yard',
      'https://example.test/g/g_1?build=build_1',
      'https://example.test/demo/build/12bc34?scenario=yard',
    ]) {
      expect(publishedPlayLink(url)).toBe(url);
      expect(CommandRequestPayload.safeParse({ ...payload, play_url: url }).success).toBe(true);
    }
    expect(CommandRequestPayload.safeParse({ ...payload, choice_kind: 'gameplay' }).success).toBe(false);
    for (const url of [
      'https://example.test/not-a-build',
      'https://example.test/demo/build',
      'https://example.test/demo/join/12bc34',
      'https://trusted.example@attacker.test/play/demo',
      'http://example.test/play/demo',
    ]) {
      expect(publishedPlayLink(url)).toBeUndefined();
      expect(CommandRequestPayload.safeParse({ ...payload, play_url: url }).success).toBe(false);
    }
  });
});
