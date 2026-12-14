import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { extname, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { workspaceRoot } from '../../outbox.js';
import { catalogRoot } from '../../skills/catalog.js';
import { parseReadabilityAnswer, readabilityPass } from '../../look/readability.js';

const exec = promisify(execFile);
const PROMPT = `Judge the image as game art at its intended display size. Score each from 0 to 10:
- value: important game elements remain distinguishable through light and dark values
- silhouette: characters, objects, and interactive shapes are recognizable by outline
- palette: gameplay roles and focal elements remain distinct without colours collapsing together
Return only JSON with exactly these keys: value, silhouette, palette, differences (concrete problems, worst first).`;

export const command: GmCommand = {
  name: 'look readability',
  summary: 'gate game art on value, silhouette, and palette readability',
  usage: '<image>',
  example: 'look readability review/character.png',
  flags: {},
  async run(ctx, args) {
    if (args.length !== 1) throw new UsageError('provide one image to check', 'gm help look readability');
    const root = workspaceRoot(ctx.cwd);
    const image = await realpath(resolve(ctx.cwd, args[0]!));
    const local = relative(root, image).split(sep).join('/');
    if (!local || local === '..' || local.startsWith('../') || local.split('/').includes('.gm'))
      throw new UsageError('image must be inside the workspace outside .gm', 'gm help look readability');
    const scratch = join(root, '.gm-mock', 'readability');
    await mkdir(scratch, { recursive: true });
    const id = randomUUID();
    const imageBytes = await readFile(image);
    const reference = join(scratch, `${id}${extname(image) || '.png'}`);
    await writeFile(reference, imageBytes);
    const referenceLocal = relative(root, reference).split(sep).join('/');
    const promptFile = join(scratch, `${id}.txt`);
    await writeFile(promptFile, PROMPT);
    const script = join(catalogRoot(root, ctx.skillsDir), 'gm-image-mock', 'scripts', 'request-mock.py');
    try {
      const result = await exec(
        'python3',
        [
          script,
          '--kind',
          'look',
          '--no-look-log',
          '--ref',
          referenceLocal,
          '--prompt-file',
          promptFile,
          '--out',
          scratch,
        ],
        { cwd: root, timeout: 620_000 },
      );
      const answer = await readFile(resolve(root, result.stdout.trim()), 'utf8');
      const scores = parseReadabilityAnswer(answer);
      const pass = readabilityPass(scores);
      const output = { image: local, verdict: pass ? 'pass' : 'fail', scores };
      const report = join(scratch, `${createHash('sha256').update(imageBytes).digest('hex')}.json`);
      await writeFile(report, `${JSON.stringify(output, null, 2)}\n`);
      ctx.out(JSON.stringify(output));
      return pass ? EXIT.ok : EXIT.failed;
    } catch (error) {
      ctx.err(error instanceof Error ? error.message : String(error));
      return EXIT.failed;
    }
  },
};
