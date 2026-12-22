import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import { escapeHtml } from '../render/html.js';
import { renderMarkdown } from './markdown.js';

export type Audience = 'human' | 'agent';
export const AUDIENCES: readonly Audience[] = ['human', 'agent'];

/** Human pages stay close to marketing: anything longer belongs in the agent docs. */
export const HUMAN_WORD_BUDGET = 160;

const FrontSchema = z
  .object({
    title: z.string().min(1),
    /** The landing page's two-line headline; lines split on `|`. */
    heading: z.string().min(1).optional(),
    summary: z.string().min(1),
    section: z.string().min(1),
    order: z.number().int(),
    kicker: z.string().min(1).optional(),
    /** The same topic in the other audience, by slug. */
    pair: z.string().min(1).optional(),
    /** A nav entry that leaves the docs (e.g. /setup); it has no page. */
    href: z.string().startsWith('/').optional(),
  })
  .strict();

export type DocPage = z.infer<typeof FrontSchema> & { audience: Audience; slug: string; body: string };

export function pageUrl(audience: Audience, slug: string): string {
  const base = audience === 'human' ? '/docs/' : '/docs/agent/';
  return slug === 'index' ? base : `${base}${slug}/`;
}

function href(page: DocPage): string {
  return page.href ?? pageUrl(page.audience, page.slug);
}

export function parsePage(audience: Audience, slug: string, source: string): DocPage {
  const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(source);
  if (!match) throw new Error(`docs/${audience}/${slug}.md has no frontmatter`);
  return { ...FrontSchema.parse(parse(match[1] ?? '')), audience, slug, body: match[2] ?? '' };
}

export function loadPages(contentRoot: string): DocPage[] {
  return AUDIENCES.flatMap((audience) =>
    readdirSync(join(contentRoot, audience))
      .filter((name) => name.endsWith('.md'))
      .map((name) => parsePage(audience, name.slice(0, -3), readFileSync(join(contentRoot, audience, name), 'utf8'))),
  ).sort((a, b) => a.order - b.order);
}

export function wordCount(markdown: string): number {
  return markdown
    .replace(/\{\w+\}/g, '')
    .split(/\s+/)
    .filter((word) => /[A-Za-z0-9]/.test(word)).length;
}

/** Replace `{{name}}` with generated Markdown; an unknown name fails the build. */
export function fillGenerated(page: DocPage, generated: Record<string, string>): DocPage {
  const body = page.body.replace(/\{\{([\w-]+)\}\}/g, (_, name: string) => {
    const section = generated[name];
    if (section === undefined) throw new Error(`docs/${page.audience}/${page.slug}.md uses unknown {{${name}}}`);
    return section;
  });
  return { ...page, body };
}

export function checkPages(pages: DocPage[]): void {
  for (const page of pages) {
    if (!page.href && !page.body.trim()) throw new Error(`docs/${page.audience}/${page.slug}.md has no content`);
    if (page.pair && !pages.some((other) => other.audience !== page.audience && other.slug === page.pair))
      throw new Error(`docs/${page.audience}/${page.slug}.md pairs with missing page ${page.pair}`);
    if (page.audience === 'human' && wordCount(page.body) > HUMAN_WORD_BUDGET)
      throw new Error(
        `docs/human/${page.slug}.md has ${wordCount(page.body)} words; human pages stay within ${HUMAN_WORD_BUDGET}`,
      );
  }
  for (const audience of AUDIENCES)
    if (!pages.some((page) => page.audience === audience && page.slug === 'index'))
      throw new Error(`docs/${audience}/index.md is missing`);
}

const STATUS: Record<string, string> = { shipped: 'Shipped', launch: 'At launch', soon: 'Coming soon' };

function statuses(html: string): string {
  return html.replace(
    /\{(shipped|launch|soon)\}/g,
    (_, status: string) => `<span class="status" data-status="${status}">${STATUS[status]}</span>`,
  );
}

function nav(pages: DocPage[], current: DocPage): string {
  const own = pages.filter((page) => page.audience === current.audience);
  const sections = [...new Set(own.map((page) => page.section))];
  const label = current.audience === 'human' ? 'Human documentation' : 'Agent documentation';
  return `<nav class="nav" aria-label="${label}">${sections
    .map(
      (section) =>
        `<div class="section-label">${escapeHtml(section)}</div>${own
          .filter((page) => page.section === section)
          .map(
            (page) =>
              `<a href="${href(page)}"${page === current ? ' aria-current="page"' : ''}>${escapeHtml(page.title)}${page.href ? ' ↗' : ''}</a>`,
          )
          .join('')}`,
    )
    .join('')}</nav>`;
}

function mobileNav(pages: DocPage[], current: DocPage): string {
  const own = pages.filter((page) => page.audience === current.audience);
  return `<label class="mobile-title" for="mobile-nav">Browse docs</label><select class="mobile-nav" id="mobile-nav" aria-label="Browse docs">${own
    .map(
      (page) =>
        `<option value="${href(page)}"${page === current ? ' selected' : ''}>${escapeHtml(page.title)}</option>`,
    )
    .join('')}</select>`;
}

function toggle(pages: DocPage[], current: DocPage): string {
  return `<div class="toggle" role="group" aria-label="Documentation audience">${AUDIENCES.map((audience) => {
    const pair =
      audience === current.audience
        ? current
        : pages.find(
            (page) =>
              page.audience === audience &&
              !page.href &&
              (page.slug === current.pair || page.pair === current.slug || (current.slug === 'index' && page.slug === 'index')),
          );
    const target = pair ? pageUrl(audience, pair.slug) : pageUrl(audience, 'index');
    return `<button type="button" data-audience="${audience}" data-href="${target}" aria-pressed="${audience === current.audience}">${audience === 'human' ? 'Human' : 'Agent'}</button>`;
  }).join('')}</div>`;
}

function cards(pages: DocPage[], current: DocPage): string {
  const own = pages.filter((page) => page.audience === current.audience && page !== current);
  return `<div class="cards">${own
    .map(
      (page, index) =>
        `<a class="card" href="${href(page)}"><small>${String(index + 1).padStart(2, '0')} / ${escapeHtml(page.kicker ?? page.section)}</small><strong>${escapeHtml(page.title)}</strong><span>${escapeHtml(page.summary)}</span><i aria-hidden="true">↗</i></a>`,
    )
    .join('')}</div>`;
}

function shell(title: string, current: DocPage, aside: string, main: string, onpage: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>${escapeHtml(title)}</title>
    <meta name="description" content="${escapeHtml(current.summary)}" />
    <link rel="stylesheet" href="/docs.css" />
    <script type="module" src="/page/docs.js"></script>
  </head>
  <body data-audience="${current.audience}" data-slug="${current.slug}">
    <header>
      <div class="top">
        <a class="brand" href="/">OPEN GAME<br />MAKER</a>
        <nav class="topnav" aria-label="Site"><a href="/">Home</a><a href="/setup">Setup</a><a href="/docs/" aria-current="page">Docs</a></nav>
      </div>
    </header>
    <div class="layout">
      <aside>
${aside}
      </aside>
      <main id="main">
${main}
      </main>
${onpage}
    </div>
  </body>
</html>
`;
}

export function renderDocPage(pages: DocPage[], current: DocPage): string {
  const { html, headings } = renderMarkdown(current.body);
  const landing = current.slug === 'index';
  const aside = `<div class="eyebrow"><span><span class="dot"></span> &nbsp;The field guide</span><span class="mobile-title">DOCS / ${current.audience === 'human' ? 'HUMAN' : 'AGENT'}</span></div>
${toggle(pages, current)}
${mobileNav(pages, current)}
${nav(pages, current)}`;
  const crumb = landing
    ? `<div class="crumb">Documentation &nbsp;/&nbsp; <b>${escapeHtml(current.title)}</b></div>`
    : `<div class="crumb"><a href="${pageUrl(current.audience, 'index')}">Documentation</a> &nbsp;/&nbsp; <b>${escapeHtml(current.title)}</b></div>`;
  const heading = (current.heading ?? current.title)
    .split('|')
    .map((line) => escapeHtml(line.trim()))
    .join('<br />');
  const main = `${crumb}
<h1>${heading}</h1>
<p class="lead">${escapeHtml(current.summary)}</p>
<div class="rule"></div>
<article class="article">
${statuses(html)}
</article>
${landing ? cards(pages, current) : `<p class="next"><a href="${pageUrl(current.audience, 'index')}">← ${current.audience === 'human' ? 'Welcome' : 'Overview'}</a></p>`}`;
  const sections = headings.filter((entry) => entry.level === 2);
  const onpage =
    sections.length > 1
      ? `<div class="onpage"><nav aria-label="On this page"><strong>ON THIS PAGE</strong>${sections
          .map((entry) => `<a href="#${entry.id}">${escapeHtml(entry.text)}</a>`)
          .join('')}</nav></div>`
      : '<div class="onpage"></div>';
  return shell(`${current.title} · Open Game Maker docs`, current, aside, main, onpage);
}

/** Every agent page as one plain Markdown file, for agents that read docs as text. */
export function renderLlmsText(pages: DocPage[]): string {
  return `${pages
    .filter((page) => page.audience === 'agent' && !page.href)
    .map((page) => `# ${page.title}\n\n${page.summary}\n\n${page.body.trim()}`)
    .join('\n\n')}\n`;
}
