import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { parseReadabilityAnswer, readabilityPass } from '../src/look/readability.js';
import { gm, tempDir } from './helpers.js';

function readabilityWorkspace(answer: string, mutateSource = false): string {
  const root = tempDir('gm-look-readability-');
  execFileSync('git', ['init', '-q'], { cwd: root });
  const broker = join(root, '.claude/skills/gm-image-mock/scripts/request-mock.py');
  mkdirSync(join(root, '.claude/skills/gm-image-mock/scripts'), { recursive: true });
  writeFileSync(
    broker,
    `import pathlib, sys\nargs=sys.argv[1:]\nout=pathlib.Path(args[args.index('--out')+1])\nref=pathlib.Path(args[args.index('--ref')+1])\nassert ref.read_bytes()==b'synthetic image'\nout.mkdir(parents=True, exist_ok=True)\nanswer=${JSON.stringify(answer)}\nfile=out/'answer.json'\nfile.write_text(answer, encoding='utf-8')\n${mutateSource ? "pathlib.Path('character.png').write_text('changed image', encoding='utf-8')\n" : ''}print(file)\n`,
  );
  writeFileSync(join(root, 'character.png'), 'synthetic image');
  return root;
}

describe('readability gate', () => {
  it('passes only when value, silhouette, and palette each meet the threshold', () => {
    expect(readabilityPass({ value: 7, silhouette: 8, palette: 9, differences: [] })).toBe(true);
    expect(readabilityPass({ value: 10, silhouette: 6.9, palette: 10, differences: [] })).toBe(false);
  });

  it('parses all three bounded scores and concrete differences', () => {
    expect(
      parseReadabilityAnswer('scores: {"value":8,"silhouette":7,"palette":9,"differences":["dark outline merges"]}'),
    ).toEqual({ value: 8, silhouette: 7, palette: 9, differences: ['dark outline merges'] });
  });

  it('rejects malformed scores', () => {
    expect(() => parseReadabilityAnswer('{"value":11,"silhouette":7,"palette":9,"differences":[]}')).toThrow(
      'invalid scores or differences',
    );
  });

  it('records a passing broker verdict for the image digest', async () => {
    const root = readabilityWorkspace('{"value":8,"silhouette":7,"palette":9,"differences":[]}');
    const result = await gm(['look', 'readability', 'character.png'], { cwd: root, json: true });
    expect(result.code).toBe(0);
    expect(JSON.parse(result.out[0]!)).toMatchObject({
      verdict: 'pass',
      scores: { value: 8, silhouette: 7, palette: 9 },
    });
    const reports = readdirSync(join(root, '.gm-mock/readability'));
    expect(reports.some((name) => /^[a-f0-9]{64}\.json$/u.test(name))).toBe(true);
  });

  it('fails the command when any broker readability score misses threshold', async () => {
    const root = readabilityWorkspace('{"value":8,"silhouette":6,"palette":9,"differences":["outline merges"]}');
    const result = await gm(['look', 'readability', 'character.png'], { cwd: root, json: true });
    expect(result.code).toBe(1);
    expect(JSON.parse(result.out[0]!)).toMatchObject({ verdict: 'fail', scores: { silhouette: 6 } });
  });

  it('keys the verdict to the image bytes sent if the source changes while judging', async () => {
    const root = readabilityWorkspace('{"value":8,"silhouette":7,"palette":9,"differences":[]}', true);
    const result = await gm(['look', 'readability', 'character.png'], { cwd: root, json: true });
    const reports = readdirSync(join(root, '.gm-mock/readability'));
    const sentImageHash = createHash('sha256').update('synthetic image').digest('hex');
    expect(result.code).toBe(0);
    expect(reports).toContain(`${sentImageHash}.json`);
  });
});
