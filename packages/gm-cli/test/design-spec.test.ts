import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { command } from '../src/commands/design/spec.js';
import { tempDir } from './helpers.js';

/** The command must hand the design pass measured numbers: boxes snapped to the image and stand-ins for artwork. */
it('writes measured data and a named editable artboard from a broker response', async () => {
  const root = tempDir('gm-design-spec-');
  execFileSync('git', ['init', '-q', root]);
  const skills = join(root, 'skills');
  const scripts = join(skills, 'gm-image-mock', 'scripts');
  mkdirSync(scripts, { recursive: true });
  const answer = {
    background: '#000000',
    paletteRoles: ['background', 'button'],
    parts: [
      { name: 'play', kind: 'button', x: 6, y: 5, width: 8, height: 6, color: '#ff0000' },
      { name: 'icon', kind: 'image', x: 1, y: 14, width: 4, height: 4, color: '#000000', assetDescription: 'star' },
    ],
  };
  // The look broker wraps the requested JSON in prose that itself contains braces.
  writeFileSync(
    join(root, 'answer.json'),
    `Measured {roughly}:\n\`\`\`json\n${JSON.stringify(answer)}\n\`\`\`\nVERDICT: pass {done}`,
  );
  writeFileSync(
    join(scripts, 'request-mock.py'),
    'import json, sys\nfrom pathlib import Path\nPath("broker-args.json").write_text(json.dumps(sys.argv[1:]))\nprint("answer.json")\n',
  );
  const pixels = Buffer.alloc(20 * 20 * 3);
  for (let y = 4; y < 12; y++) for (let x = 5; x < 15; x++) pixels[(y * 20 + x) * 3] = 255;
  await sharp(pixels, { raw: { width: 20, height: 20, channels: 3 } })
    .png()
    .toFile(join(root, 'screen.png'));
  const messages: string[] = [];
  const ctx = { cwd: root, skillsDir: skills, out: (line: string) => messages.push(line) } as never;
  expect(await command.run(ctx, ['screen.png'], { out: 'artboard' })).toBe(0);
  const spec = JSON.parse(readFileSync(join(root, 'artboard', 'spec.json'), 'utf8'));
  expect(spec).toMatchObject({
    width: 20,
    height: 20,
    palette: [
      { hex: '#000000', role: 'background' },
      { hex: '#ff0000', role: 'button' },
    ],
    visionParts: answer.parts,
    parts: [
      { ...answer.parts[0], x: 5, y: 4, width: 10, height: 8 },
      { ...answer.parts[1], standIn: 'stand-ins/icon.png' },
    ],
  });
  expect(existsSync(join(root, 'artboard', 'stand-ins', 'icon.png'))).toBe(true);
  const html = readFileSync(join(root, 'artboard', 'index.html'), 'utf8');
  expect(html).toContain('data-part="play"');
  expect(html).toContain('data-stand-in="stand-ins/icon.png"');
  const args = JSON.parse(readFileSync(join(root, 'broker-args.json'), 'utf8')) as string[];
  expect(args[args.indexOf('--ref') + 1]).toBe(join(root, 'screen.png'));
  expect(readFileSync(args[args.indexOf('--prompt-file') + 1]!, 'utf8')).toContain('Edge coordinates');
  expect(messages[0]).toContain('gm look score');
  const written = readFileSync(join(root, 'artboard', 'spec.json'), 'utf8');
  await expect(command.run(ctx, ['screen.png'], { out: 'artboard' })).rejects.toThrow(
    'output directory already exists',
  );
  expect(readFileSync(join(root, 'artboard', 'spec.json'), 'utf8')).toBe(written);
  expect(await command.run(ctx, ['screen.png'], {})).toBe(0);
  expect(readFileSync(join(root, 'design-spec', 'index.html'), 'utf8')).toContain('data-part="play"');
});
