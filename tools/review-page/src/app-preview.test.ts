import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { expect, it } from 'vitest';

it('opens the configured app preview from core UI cards and preserves other review links', () => {
  const root = mkdtempSync(join(tmpdir(), 'review-app-preview-'));
  try {
    const executable = (name: string, script: string) => {
      const path = join(root, name);
      writeFileSync(path, `#!${process.execPath}\n${script}\n`, { mode: 0o755 });
      return path;
    };
    const aiur = executable(
      'aiur',
      `if (process.argv.includes('--filter')) {
        console.log('Commands captured\\ndec_a9 Needs you\\ndec_a10 Needs you');
      } else {
        const id = process.argv[3];
        console.log(JSON.stringify({ data: { selected: {
          decision_id: id, question: 'Review ' + id, created_at: '2026-12-12T00:00:00Z',
          ticket: { identifier: id.slice(5) }, options: [{ id: 'yes', label: 'Yes' }],
        } } }));
      }`,
    );
    const idleAiur = executable('idle-aiur', "console.log('Commands captured')");
    const gh = executable(
      'gh',
      `const args = process.argv.slice(2);
      const repository = args[args.indexOf('--repo') + 1];
      const labels = (number) => ([1, 3, 5, 7, 9].includes(number) ? ['role:ui'] : ['role:ops'])
        .map((name) => ({ name }));
      const issue = (number) => ({
        number, title: 'Review ' + number, author: { login: 'worker' }, labels: labels(number),
        body: number <= 3 ? '![Phone screenshot](https://media.example.test/phone.png)' : '',
        updatedAt: '2026-12-12T00:00:00Z',
      });
      let result;
      if (args[0] === 'pr') result = [];
      else if (args[1] === 'list') result = (args.includes('pc:human-review') ? [9] : repository.endsWith('/core') ? [1, 2, 7, 8] : [3]).map(issue);
      else if (args.includes('comments')) result = { comments: [] };
      else result = { labels: labels(Number(args[2])) };
      console.log(JSON.stringify(result));`,
    );
    const ffmpeg = executable(
      'ffmpeg',
      "const fs = require('node:fs'); fs.copyFileSync(process.argv[process.argv.indexOf('-i') + 1], process.argv.at(-1));",
    );
    const origin = 'https://preview.example.test:8444';
    const photo = join(root, 'phone.png');
    writeFileSync(photo, 'fixture image bytes');
    const rounds = join(root, 'rounds.jsonl');
    const reviewUrl = `${origin}/all?view=review&literal=$$`;
    const gameUrl = 'https://games.example.test/details';
    writeFileSync(
      rounds,
      [
        { key: 'app', ticket: 4, link: reviewUrl },
        { key: 'game', ticket: 5, repo: 'open-games', image: photo, link: gameUrl },
        { key: 'unrelated', ticket: 6, link: gameUrl },
      ]
        .map((card) => JSON.stringify(card))
        .join('\n'),
    );
    const source = { checkout: root, aiur, gh, trustedAuthors: ['worker'] };
    const config = join(root, 'config.json');
    const inventory = join(root, 'inventory.json');
    writeFileSync(inventory, '[]');
    writeFileSync(
      config,
      JSON.stringify({
        sources: [
          {
            ...source,
            aiur: idleAiur,
            key: 'core',
            repository: 'example/core',
            decideRepo: 'core',
            appPreviewOrigin: origin,
          },
          {
            ...source,
            id: 'pc',
            key: 'core',
            repository: 'example/core',
            decideRepo: 'core',
            reviewLabel: 'pc:human-review',
          },
          { ...source, aiur: idleAiur, key: 'open-games', repository: 'example/games', decideRepo: 'og' },
        ],
        mediaRoots: [root],
        feeds: { rounds },
        ffmpeg,
        output: join(root, 'output'),
        state: join(root, 'state'),
        artifactUrl: 'https://artifact.example.test',
        initialPublished: inventory,
      }),
    );
    execFileSync(process.execPath, [join(import.meta.dirname, 'cli.ts'), 'build', config]);
    const dom = new JSDOM(readFileSync(join(root, 'output/index.html'), 'utf8'), { runScripts: 'dangerously' });
    try {
      const link = (card: string) => dom.window.document.querySelector<HTMLAnchorElement>(`#${card} a`);
      expect(link('ticket-core-1')?.textContent).toBe('Open app preview');
      expect(link('ticket-core-1')?.href).toBe(`${origin}/`);
      expect(link('ticket-core-2')).toBeNull();
      expect(link('ticket-open-games-3')).toBeNull();
      expect(link('ticket-core-7')?.href).toBe(`${origin}/`);
      expect(dom.window.document.querySelector('#ticket-core-8')).toBeNull();
      expect(link('dec_a9')?.href).toBe(`${origin}/`);
      expect(dom.window.document.querySelector('#dec_a10')).toBeNull();
      expect(link('pack-rounds-app')?.textContent).toBe('Open app preview');
      expect(link('pack-rounds-app')?.href).toBe(reviewUrl);
      expect(dom.window.document.querySelectorAll('#pack-rounds-app a')).toHaveLength(1);
      expect(link('pack-rounds-game')?.textContent).toBe('games.example.test');
      expect(link('pack-rounds-game')?.href).toBe(gameUrl);
      expect(dom.window.document.querySelector('#pack-rounds-unrelated')).toBeNull();
    } finally {
      dom.window.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
