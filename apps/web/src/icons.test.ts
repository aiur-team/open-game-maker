import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import ts from 'typescript';
import { expect, it } from 'vitest';

import { ICONS } from './icons';

it('keeps every icon a Phosphor 256 grid SVG drawn in currentColor', () => {
  for (const [name, svg] of Object.entries(ICONS)) {
    expect(svg, name).toMatch(/^<svg viewBox="-?\d+ -?\d+ 256 256" fill="currentColor" aria-hidden="true">.+<\/svg>$/s);
  }
  expect(Object.keys(ICONS)).toEqual(expect.arrayContaining(['bug', 'close', 'soundOn', 'soundOff']));
});

it('keeps the retired hammer icon out of the menu icon set', () => {
  expect(ICONS).not.toHaveProperty('hammer');
});

it('centres the New Game castle drawing in its view box', async () => {
  const { info } = await sharp(Buffer.from(ICONS['ng-castle']!)).trim().toBuffer({ resolveWithObject: true });
  const centerY = info.height / 2 - info.trimOffsetTop!;
  expect(Math.abs(centerY - 128)).toBeLessThanOrEqual(1);
});

it('keeps one heavier pencil in the icon set', () => {
  const pencilNames = Object.keys(ICONS).filter((name) => /pencil|sketch|^edit/i.test(name));
  expect(pencilNames).toEqual(['edit']);
  expect(ICONS.edit).toBe(
    '<svg viewBox="0 0 256 256" fill="currentColor" aria-hidden="true">' +
      '<g fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round">' +
      '<g transform="scale(10.667)" stroke-width="2.5"><path d="M3.5 15.5 15.5 3.5 20.5 8.5 8.5 20.5h-5zM12 7l5 5"/></g></g></svg>',
  );
});

function isPencilLabel(attribute: ts.JsxAttributeLike): boolean {
  if (!ts.isJsxAttribute(attribute) || !ts.isIdentifier(attribute.name) || attribute.name.text !== 'aria-label') {
    return false;
  }
  const value = attribute.initializer;
  const label = value && ts.isJsxExpression(value) ? value.expression : value;
  if (!label) return false;
  if (ts.isTemplateExpression(label)) return label.head.text === 'Add note for ';
  return ts.isStringLiteralLike(label) && /^(?:Edit|Game editor|Type it|Add note for .+)$/u.test(label.text);
}

function findSvg(node: ts.Node): true | undefined {
  if (ts.isJsxOpeningLikeElement(node) && ts.isIdentifier(node.tagName) && node.tagName.text === 'svg') return true;
  return ts.forEachChild(node, findSvg);
}

function hasInlinePencil(source: string): boolean {
  if (!source.includes('<svg') || !source.includes('aria-label')) return false;

  function visit(node: ts.Node): true | undefined {
    const tag = ts.isJsxElement(node) ? node.openingElement : node;
    if (ts.isJsxOpeningLikeElement(tag) && tag.attributes.properties.some(isPencilLabel)) {
      if (ts.forEachChild(node, findSvg)) return true;
    }
    return ts.forEachChild(node, visit);
  }

  return visit(ts.createSourceFile('source.tsx', source, ts.ScriptTarget.Latest)) === true;
}

it.each([
  '<GlassButton aria-label="Edit" onClick={() => edit()}><svg /></GlassButton>',
  '<GlassButton aria-label={"Edit"}><span className="icon"><svg /></span></GlassButton>',
  '<GlassOrb aria-label={`Add note for ${cell.label}`}><svg /></GlassOrb>',
])('detects inline SVGs in pencil controls: %s', (source) => {
  expect(hasInlinePencil(source)).toBe(true);
});

it('keeps retired pencil drawings, Unicode substitutes, and inline pencil SVGs out of app source', () => {
  const legacyPencil =
    /[\u270e-\u2710\u{1f589}]|221\.66,90\.34,192,120|M14\.5 4 20 9\.5 9\.5 20H4|m48 176-8 40 40-8L200 88|<Icon\s+name=["'](?:pencil|sketch)["']/u;
  const src = resolve(process.cwd(), 'src');
  const files = readdirSync(src, { recursive: true, withFileTypes: true });
  const violations: string[] = [];
  for (const file of files) {
    if (!file.isFile() || !/\.(?:tsx?|css|svg)$/.test(file.name) || /\.test\./.test(file.name)) continue;
    const path = `${file.parentPath}/${file.name}`;
    const source = readFileSync(path, 'utf8');
    if (legacyPencil.test(source) || (path.endsWith('.tsx') && hasInlinePencil(source))) violations.push(path);
  }
  expect(violations).toEqual([]);
});

it('fills the play triangle, so play buttons, chips and counters never show an outline (#3406)', () => {
  const svg = new DOMParser().parseFromString(ICONS.play!, 'image/svg+xml');
  expect(svg.querySelector('path')?.getAttribute('fill')).toBe('currentColor');
});

/** A JSX attribute's static text: "Edit", {'Edit'} and {`Edit`} all read as Edit. */
function staticText(value: ts.JsxAttributeValue | undefined): string | undefined {
  const node = value && ts.isJsxExpression(value) ? value.expression : value;
  return node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : undefined;
}

/** An Edit control drawn as a raw GlassOrb or GlassButton instead of the shared yellow GlassEditButton. */
function rawEditControls(source: string): number {
  if (!/["'`]Edit["'`]/.test(source)) return 0;
  let count = 0;
  const visit = (node: ts.Node): void => {
    if (
      ts.isJsxOpeningLikeElement(node) &&
      ts.isIdentifier(node.tagName) &&
      /^Glass(?:Orb|Button)$/.test(node.tagName.text) &&
      node.attributes.properties.some(
        (attribute) =>
          ts.isJsxAttribute(attribute) &&
          ts.isIdentifier(attribute.name) &&
          attribute.name.text === 'aria-label' &&
          staticText(attribute.initializer) === 'Edit',
      )
    )
      count += 1;
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile('source.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
  return count;
}

it('detects an Edit control that skips the shared yellow Edit button', () => {
  expect(rawEditControls('<GlassOrb aria-label="Edit" onClick={() => edit()}><Icon name="edit" /></GlassOrb>')).toBe(1);
  expect(rawEditControls('<GlassButton aria-label={\'Edit\'}><Icon name="edit" /></GlassButton>')).toBe(1);
  expect(rawEditControls('<GlassOrb aria-label={`Edit`} />')).toBe(1);
  expect(rawEditControls('<GlassEditButton onClick={() => edit()} />')).toBe(0);
});

it('draws every Edit control with GlassEditButton, so Edit is the one yellow everywhere (#3406)', () => {
  const src = resolve(process.cwd(), 'src');
  const violations = readdirSync(src, { recursive: true, withFileTypes: true })
    .filter((file) => file.isFile() && file.name.endsWith('.tsx') && !/\.test\./.test(file.name))
    .map((file) => `${file.parentPath}/${file.name}`)
    .filter((path) => rawEditControls(readFileSync(path, 'utf8')) > 0);
  expect(violations).toEqual([]);
});
