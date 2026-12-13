import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

function read(path: string): string {
  return readFileSync(`${ROOT}/${path}`, 'utf8');
}

describe('gm asset showcase workflow', () => {
  it('documents a pre-rendered, private-library showcase contract', () => {
    const skill = read('skills/gm-asset-showcase/SKILL.md');
    const router = read('skills/gm-core/SKILL.md');
    const docs = read('docs/reference/thumbnail-scenes.md');

    expect(router).toContain('| gm-asset-showcase |');
    expect(skill).toContain('H.264');
    expect(skill).toContain('faststart');
    expect(skill).toMatch(/muted/i);
    expect(skill).toMatch(/playsinline/i);
    expect(skill).toContain('GIF');
    expect(skill).toContain('poster');
    expect(skill).toMatch(/per[- ]region/i);
    expect(skill).toMatch(/per[- ]sheet/i);
    expect(skill).toMatch(/stable (actor )?id/i);
    expect(skill).toMatch(/action.*target.*timing/is);
    expect(skill).toMatch(/diamond seam/i);
    expect(skill).toMatch(/never.*(?:canvas|game engine|compositor)/is);
    expect(docs).toContain('## Set showcase contract');
    expect(docs).toMatch(/MP4.*GIF.*poster/is);
    expect(docs).toMatch(/pre-rendered media only/i);
  });

  it('runs the authored C2 finish in the managed forge environment', () => {
    const workflow = read('skills/gm-asset-showcase/references/authored-scenes.md');

    expect(workflow).toContain('gm py -- -I skills/gm-sprite-forge/scripts/pixel_finish_c.py');
  });

  it('specifies the grayscale depth encoding required by the C2 finish', () => {
    const workflow = read('skills/gm-asset-showcase/references/authored-scenes.md');
    const comparison = workflow.split('## Isometric C2 comparison')[1]?.split('\n## ')[0];

    expect(comparison).toMatch(/single-channel 16-bit grayscale depth PNGs/);
    expect(comparison).toMatch(/near depth maps to 0 and far depth maps to 65535/);
  });

  it('gives each authored family and aspect its own seek manifest', () => {
    const workflow = read('skills/gm-asset-showcase/references/authored-scenes.md');

    expect(workflow).toContain('<family>/<aspect>/manifest.json');
    expect(workflow).toContain('`regionVideoUrl` at the matching family master');
  });

  it('sets the cut list output size for both trailer aspects', () => {
    const workflow = read('skills/gm-asset-showcase/references/authored-scenes.md');

    expect(workflow).toMatch(/"size":\s*\[1280,\s*720\]/);
    expect(workflow).toMatch(/"size":\s*\[720,\s*1280\]/);
  });

  it.each(['assemble.py', 'selfcheck.py'])('skips trailer probes and timeline extraction when %s fails', (failed) => {
    const workflow = read('skills/gm-asset-showcase/references/authored-scenes.md');
    const commands = workflow.match(/```sh\n(python3 -I skills\/gm-trailer\/scripts\/assemble\.py[^]*?)\n```/)?.[1];
    expect(commands).toBeDefined();

    const script = `
python3() { printf '%s\\n' "$2"; [ "\${2##*/}" != "$FAIL_TRAILER_STEP" ]; }
ffprobe() { printf 'probe\\n'; }
rg() { return 0; }
mktemp() { printf 'test-timeline\\n'; }
ffmpeg() { printf 'timeline\\n'; }
${commands}
`;
    const result = spawnSync('/bin/sh', [], {
      input: script,
      encoding: 'utf8',
      env: { PATH: '', FAIL_TRAILER_STEP: failed },
    });

    expect(result.stdout).toContain(`/${failed}\n`);
    expect(result.status).toBe(1);
    expect(result.stdout).not.toMatch(/probe|timeline/);
  });

  it('extracts each authored trailer timeline into a fresh directory', () => {
    const workflow = read('skills/gm-asset-showcase/references/authored-scenes.md');

    expect(workflow).toMatch(/timeline_dir=\$\(mktemp -d [^\n]+\) &&\s+ffmpeg [^\n]+"\$timeline_dir\/frame-%03d\.png"/);
  });

  it('scopes the runner and paired-track completion gate to sprite showcases', () => {
    const skill = read('skills/gm-asset-showcase/SKILL.md');

    expect(skill.match(/^## .*completion gate$/gim)).toEqual(['## Sprite showcase completion gate']);
  });

  it('stages model-derived sprites where the showcase catalog can resolve them', () => {
    const workflow = read('skills/gm-asset-showcase/references/authored-scenes.md');
    const spriteWorkflow = workflow.split('## 3D models in a sprite showcase')[1];

    expect(spriteWorkflow).toContain('packs/<derived-pack>/<version>/extracted/');
    expect(spriteWorkflow).toContain('`pack.json`');
    expect(spriteWorkflow).toContain('`--catalog`');
  });

  it('gives rotating model-derived sheet sprites a PNG for every configured direction', () => {
    const workflow = read('skills/gm-asset-showcase/references/authored-scenes.md');
    const spriteWorkflow = workflow.split('## 3D models in a sprite showcase')[1];

    expect(spriteWorkflow).toMatch(/every direction in `layout\.directions` as\s+one comma-separated `--dirs`/);
    expect(spriteWorkflow).toMatch(/rotating sheet sprites, map each direction[^.]+`sprite\.facings`/s);
  });
});
