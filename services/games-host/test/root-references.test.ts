import { expect, it } from 'vitest';
import { rewriteRootReferences } from '../src/root-references.js';

it('rewrites references in a multi-megabyte legacy bundle without overflowing', () => {
  const large = '\\x'.repeat(16 * 1024 * 1024);
  const input = `const data = "${large}"; const asset = "/media/logo.png";`;
  expect(rewriteRootReferences(input, (value) => (value.startsWith('/') ? `/game${value}` : value))).toBe(
    `const data = "${large}"; const asset = "/game/media/logo.png";`,
  );
});

it('takes time in step with the text, whatever is left open in it', () => {
  const half = 1_000_000;
  const texts = ['"' + '\\"'.repeat(half), '<script>'.repeat(half / 4), '<script <style '.repeat(half / 8)];
  texts.push('<!--'.repeat(half / 2), '/* '.repeat(half), 'url('.repeat(half / 2), '<style></script>'.repeat(half / 8));
  const started = performance.now();
  for (const text of texts)
    for (const html of [false, true])
      expect(rewriteRootReferences(text, (value) => value, true, html) === text).toBe(true);
  /* Hours when each start looked through the rest of the text. */
  expect(performance.now() - started).toBeLessThan(15_000);
});

it('still rewrites what follows something left open', () => {
  const rewrite = (value: string) => value.replace(/^\/a/u, '/b');
  expect(rewriteRootReferences(`/* it's "/a/1" \`/a/2\``, rewrite)).toBe(`/* it's "/b/1" \`/b/2\``);
  expect(rewriteRootReferences('<script>"/a/1"<style>url(/a/2)</style>', rewrite, false, true)).toBe(
    '<script>"/b/1"<style>url(/b/2)</style>',
  );
});
