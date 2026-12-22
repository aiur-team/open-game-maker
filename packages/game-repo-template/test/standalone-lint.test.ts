import { expect, it } from 'vitest';
import { readTemplate } from '../src/files.js';
import { renderStandaloneTemplate } from '../src/index.js';
import { fakePin } from './standalone-pin.js';

it('ships the root lint gate in both the template and its required workflow', () => {
  const manifest = JSON.parse(readTemplate('standalone/package.json'));
  const { files } = renderStandaloneTemplate({
    slug: 'lantern',
    title: 'Lantern',
    repo: 'example/lantern',
    port: 4210,
    pin: fakePin,
  });
  const text = (path: string) => files.find((file) => file.path === path)?.content;
  expect(manifest.scripts.lint).toBe('eslint .');
  expect(manifest.devDependencies.eslint).toBe('10.14.0');
  expect(text('eslint.config.mjs')).toContain('typescript-eslint');
  // An imported game's own source is pinned there, so nobody can fix a finding in it.
  expect(text('eslint.config.mjs')).toContain("'upstream/**'");
  expect(text('.github/workflows/ci.yml')).toContain('pnpm run lint');
  expect(JSON.parse(text('package.json')!).scripts.lint).toBe('eslint .');
});

it('refuses an imported pinned manifest without a lint gate', () => {
  const pin = { ...fakePin, manifest: { ...fakePin.manifest, scripts: { build: 'vite build', test: 'vitest run' } } };
  expect(() =>
    renderStandaloneTemplate({ slug: 'lantern', title: 'Lantern', repo: 'example/lantern', port: 4210, pin }),
  ).toThrow('standalone game requires a lint script');
});
