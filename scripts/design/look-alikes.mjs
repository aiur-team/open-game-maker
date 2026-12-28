#!/usr/bin/env node
/**
 * Lists the parts of a design that look like a component of the app but are not that component (#3945, Kevin
 * 2026-12-22: "single components etc to reduce churn and deviations with prod implementation"). The publish hook adds
 * the list to its answer, so the design is corrected before it is built.
 *
 *   node scripts/design/look-alikes.mjs <design.html>…
 *
 * A part counts as the app's when it carries a class the library documents in docs/design/ogm-glass/components.md, or
 * the library's own `ogm-…` class.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** What a plain element of each kind should be, and the kit's part to copy. */
const KINDS = [
  [/^<button\b/i, 'GlassButton or GlassOrb'],
  [/^<(?:input|textarea)\b/i, 'GlassInput'],
  [/^<select\b/i, 'GlassSelect'],
  [/^<progress\b|role="progressbar"/i, 'GlassProgress'],
  [/role="switch"/i, 'GlassSwitch'],
  [/^<dialog\b|role="dialog"/i, 'GlassDialog'],
  [/role="tablist"/i, 'GlassSegmented'],
];

/** The design classes the library documents. */
export function libraryClasses(root = ROOT) {
  const table = readFileSync(join(root, 'docs/design/ogm-glass/components.md'), 'utf8');
  const cells = table
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .map((line) => line.split('|')[2] ?? '');
  return new Set(
    cells
      .join(' ')
      .match(/\.[a-z][\w-]*/g)
      ?.map((name) => name.slice(1)) ?? [],
  );
}

/** [{ component, count, example }] for one page of a design. */
export function lookAlikes(html, known) {
  const found = new Map();
  const markup = html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<!--[\s\S]*?-->/g, '');
  for (const [tag] of markup.matchAll(/<[a-z][^<>]*>/gi)) {
    /* The more telling role wins over the tag: a switch is a <button role="switch">. */
    const component = [...KINDS].reverse().find(([pattern]) => pattern.test(tag))?.[1];
    if (!component || /type=\\?"hidden/i.test(tag)) continue;
    const classes = /\bclass=\\?"([^"\\]*)/.exec(tag)?.[1].split(/\s+/) ?? [];
    if (classes.some((name) => known.has(name) || name.startsWith('ogm-'))) continue;
    const old = found.get(component) ?? { component, count: 0, example: tag.slice(0, 140) };
    found.set(component, { ...old, count: old.count + 1 });
  }
  return [...found.values()].sort((a, b) => b.count - a.count);
}

export function report(html, root = ROOT) {
  const found = lookAlikes(html, libraryClasses(root));
  if (!found.length) return '';
  const lines = found.map(({ component, count, example }) => `- ${count} × looks like ${component}: ${example}`);
  return [
    'These parts look like a component of the app but are not it. Use the one in prototypes/ui/_kit/parts:',
    ...lines,
  ].join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  for (const file of process.argv.slice(2))
    process.stdout.write(`${file}\n${report(readFileSync(file, 'utf8')) || 'only parts of the app'}\n`);
