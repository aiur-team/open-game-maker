import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

/* Kevin 12-18: "remove all grey background gradients from all cards across the app. devices card has the correct
   style". The Devices row is a flat fill; a gloss layer over a card, row, list, album or chat bubble brings the grey
   gradient back. Buttons, orbs, pills and avatars keep their gloss. */
const cardSelector =
  /\.(ogm-glass-row|ogm-glass-menu-item|ogm-menu-list|ogm-message-(agent|self)|ogm-glass-card|ogm-work-card|ogm-work-table-group|asset-browser-album|ogm-save-history-list|ogm-option-glossy|fd-summary|fd-state|ft-link|wk|build-chat-row|mcard)(?![\w-])/;

// #3517, Executor 2026-12-20: only the Talk board's two actual conversation bubble styles use its original gloss.
const talkBoardBubbles = new Set([
  '.ogm-talk-board .ogm-message-agent:not(.ogm-message-failed)',
  '.ogm-talk-board .ogm-message-self:not(.ogm-message-failed)',
]);

function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return cssFiles(path);
    return entry.name.endsWith('.css') ? [path] : [];
  });
}

describe('card backgrounds', () => {
  it('keeps every card and row flat, like the Devices row', () => {
    const findings: string[] = [];
    for (const file of cssFiles(resolve(process.cwd(), 'src'))) {
      const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const rule of css.split('}')) {
        /* The innermost block: a chunk can open with an at-rule such as @media before its first rule. */
        const open = rule.lastIndexOf('{');
        if (open === -1) continue;
        const selector = rule.slice(0, open).split('{').pop()!;
        const body = rule.slice(open + 1);
        if (!cardSelector.test(selector)) continue;
        if (file.endsWith(join('glass', 'talk-board.css')) && talkBoardBubbles.has(selector.trim())) continue;
        for (const declaration of body.split(';')) {
          if (/^\s*background(-image)?\s*:[^;]*gloss/.test(declaration)) {
            findings.push(`${file}: ${selector.trim()} -> ${declaration.trim()}`);
          }
        }
      }
    }
    expect(findings).toEqual([]);
  });
});
