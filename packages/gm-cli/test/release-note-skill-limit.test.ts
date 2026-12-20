import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { ReleaseNoteFileSchema } from '../src/release-note-file.js';

const skill = readFileSync(
  fileURLToPath(new URL('../../../skills/gm-release-version/SKILL.md', import.meta.url)),
  'utf8',
);

describe('gm-release-version skill', () => {
  it('states the release note text limit from ReleaseNoteFileSchema', () => {
    const limit = ReleaseNoteFileSchema.shape.text.maxLength;
    expect(limit).toBeGreaterThan(0);
    expect(skill).toContain(`\`text\` is at most ${limit} characters`);
  });
});
