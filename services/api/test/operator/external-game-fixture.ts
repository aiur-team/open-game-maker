import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { builtFiles, manifest } from '../builds/fixtures.js';

export function fixtureFork(root: string, slug: string) {
  const fork = join(root, 'fork');
  mkdirSync(fork);
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', fork, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', ...args]);
  git('init', '-q', '-b', 'main');
  const history: Array<{ sha: string; text: string }> = [];
  writeFileSync(join(fork, 'gm.manifest.json'), JSON.stringify({ ...manifest(), id: slug, title: 'Colour Clock' }));
  writeFileSync(
    join(fork, 'index.html'),
    '<!doctype html><meta charset="utf-8"><title>Colour Clock</title><main>Clock colour: <output id="clock"></output></main><script src="./assets/main.js" defer></script>\n',
  );

  return {
    fork,
    revise(colour: string) {
      writeFileSync(join(fork, 'game.js'), `document.querySelector('#clock').textContent = '${colour}';\n`);
      git('add', 'game.js', 'gm.manifest.json', 'index.html');
      git('commit', '-qm', `Clock turns ${colour}`);
      const sha = git('rev-parse', 'HEAD').toString().trim();
      history.push({ sha, text: `Clock turns ${colour}` });
      return sha;
    },
    archive(sha: string, credits = true) {
      const output = builtFiles(join(root, sha), { credits });
      const through = history.findIndex((entry) => entry.sha === sha);
      writeFileSync(
        join(output, '.ogm-release-notes.json'),
        JSON.stringify({
          baseReleaseId: null,
          baseSha: null,
          entries: history.slice(0, through + 1).map((entry) => ({
            source: `commit:${entry.sha}`,
            kind: 'change',
            impact: 'patch',
            text: entry.text,
          })),
        }),
      );
      writeFileSync(join(output, 'index.html'), git('show', `${sha}:index.html`));
      writeFileSync(join(output, 'manifest.json'), git('show', `${sha}:gm.manifest.json`));
      writeFileSync(join(output, 'assets', 'main.js'), git('show', `${sha}:game.js`));
      return execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', output, '.']);
    },
  };
}
