import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';

import { command } from '../src/commands/work/pr-check.js';
import type { GmContext } from '../src/command.js';
import { tempDir } from './helpers.js';

function fixture(withLibrary = true) {
  const root = tempDir('gm-ui-pr-check-');
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, '-c', 'user.name=test', '-c', 'user.email=test@example.test', ...args]);
  const file = (path: string, text: string) => {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  };
  git('init', '-q');
  file('README.md', 'base');
  if (withLibrary) {
    file(
      'games/cellar/design/ui-library.json',
      JSON.stringify({
        gallery: 'design/ui/gallery.html',
        sources: ['src/ui/kit.css'],
        components: ['gc-chip (HUD chip)'],
      }),
    );
    file('games/cellar/design/ui/gallery.html', '<div class="gc-chip"></div>');
    file('games/cellar/src/ui/kit.css', '.gc-chip { color: #abcdef; }');
  }
  git('add', '-A');
  git('commit', '-qm', 'base');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  file(
    'bin/gh',
    `#!/bin/sh\ncase "$2$3" in\n  *issues/10/comments*) exit 0 ;;\n  *issues/10) cat "$FAKE_ISSUE" ;;\n  *pulls?*) exit 0 ;;\n  *) exit 1 ;;\nesac\n`,
  );
  chmodSync(join(root, 'bin/gh'), 0o755);
  file('issue.json', JSON.stringify({ number: 10, labels: [{ name: 'role:ui' }], body: '' }));
  const errors: string[] = [];
  const ctx = {
    cwd: root,
    env: { PATH: `${join(root, 'bin')}:${process.env.PATH}`, FAKE_ISSUE: join(root, 'issue.json') },
    json: false,
    err: (line: string) => errors.push(line),
    out() {},
  } as GmContext;
  const body =
    'Refs #10\n\nRoles: used none; added none; dropped none\n\n## Related work\nReused: kit\nOverlap: none\nVerdict: build\n\n## UI review\nImpeccable: Checked contrast and hierarchy against the approved screen.\n';
  file('pr.md', body);
  return {
    root,
    file,
    git,
    errors,
    body,
    issue: (labels: string[], issueBody = '') =>
      file('issue.json', JSON.stringify({ number: 10, labels: labels.map((name) => ({ name })), body: issueBody })),
    commit: () => {
      git('add', 'games');
      git('commit', '-qm', 'ui change');
    },
    check: async () => {
      errors.length = 0;
      return command.run(ctx, [], { body: 'pr.md', base: 'origin/main', pr: 99 });
    },
    checkFrom: async (cwd: string) => {
      errors.length = 0;
      return command.run({ ...ctx, cwd } as GmContext, [], { body: join(root, 'pr.md'), base: 'origin/main', pr: 99 });
    },
  };
}

it('checks a UI change against the declared library and the critique notes', async () => {
  const f = fixture();
  f.file('games/cellar/src/ui/panel.ts', `export const view = '<div style="color: #123456">New panel</div>';\n`);
  f.commit();
  f.file('pr.md', f.body.replace(/\n## UI review[\s\S]*/, ''));
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('raw hex');
  expect(f.errors.join('\n')).toContain('library');
  expect(f.errors.join('\n')).toContain('Impeccable');
});

it('accepts use of an existing component without penalizing old library colours', async () => {
  const f = fixture();
  f.file('games/cellar/src/ui/panel.ts', `export const view = '<div class="gc-chip">Health</div>';\n`);
  f.commit();
  expect(await f.check()).toBe(0);
  f.file('pr.md', f.body.replace(/\n## UI review[\s\S]*/, ''));
  expect(await f.check()).toBe(1);
});

it('accepts a library source modification and checks design exports when one was approved', async () => {
  const f = fixture();
  f.file(
    'games/cellar/src/ui/kit.css',
    '.gc-chip { color: #abcdef; }\n:root { --accent: #123456; }\n.gc-panel { color: var(--accent); }\n',
  );
  f.file('games/cellar/design/screen/export.html', '<div class="gc-chip"></div>');
  f.issue(['role:ui', 'design:approved'], 'Design: games/cellar/design/screen/export.html');
  f.commit();
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('UI review needs Design:');
  f.file('pr.md', f.body + 'Design: games/cellar/design/screen/export.html\n');
  const result = await f.check();
  expect(result, f.errors.join('\n')).toBe(0);
  f.issue(['role:ui', 'design:approved'], 'Design: games/cellar/design/missing/export.html');
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('design source');
});

it('does not gate unrelated tickets or games that have not declared a library', async () => {
  const f = fixture(false);
  f.file('games/cellar/src/ui/panel.ts', "export const color = '#123456';\n");
  f.commit();
  expect(await f.check()).toBe(0);
  expect(f.errors.join('\n')).toContain('no UI library');
  f.issue(['role:gameplay']);
  expect(await f.check()).toBe(0);
  expect(f.errors.join('\n')).not.toContain('no UI library');
});

it('recognizes imports, ignores selector IDs, and rejects newly added numeric hex colours', async () => {
  const f = fixture();
  f.file(
    'games/cellar/src/ui/panel.ts',
    "import './kit.css';\nconst root = document.querySelector('#abc');\nexport const tint = 0xaabbcc;\n",
  );
  f.commit();
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('raw hex colour');
  f.file('games/cellar/src/ui/panel.ts', "import './kit.css';\nconst root = document.querySelector('#abc');\n");
  f.commit();
  expect(await f.check()).toBe(0);
});

it('fails invalid or removed library declarations instead of silently skipping them', async () => {
  const f = fixture();
  f.file('games/cellar/design/ui-library.json', JSON.stringify({ gallery: '../other.html' }));
  f.file('games/cellar/src/ui/panel.ts', 'export const text = "panel";\n');
  f.commit();
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('invalid UI library');
  f.git('rm', 'games/cellar/design/ui-library.json');
  f.git('commit', '-qm', 'remove library');
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('declared UI library was removed');
});

it('does not treat a component mentioned in a comment as library use', async () => {
  const f = fixture();
  f.file('games/cellar/src/ui/panel.ts', '// Reuse class gc-chip later.\nexport const view = "panel";\n');
  f.commit();
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('touch or use its declared UI library');
});

it.each(['src/ui/panel.ts', 'src/engine.ts', 'assets/pause.png'])(
  'fails closed when linked ticket labels cannot be read for a change to %s',
  async (path) => {
    const f = fixture();
    f.file(`games/cellar/${path}`, 'updated file\n');
    f.commit();
    f.file('bin/gh', '#!/bin/sh\necho unavailable >&2\nexit 1\n');
    expect(await f.check()).toBe(1);
    expect(f.errors.join('\n')).toContain('Could not read linked ticket labels');
  },
);

it('checks critique and approved exports even if the game has no library', async () => {
  const f = fixture(false);
  f.file('games/cellar/src/ui/panel.ts', 'export const panel = "panel";\n');
  f.commit();
  f.issue(['role:ui', 'design:approved'], 'Design: games/cellar/design/missing.html');
  f.file('pr.md', f.body.replace(/\n## UI review[\s\S]*/, ''));
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('Impeccable');
  expect(f.errors.join('\n')).toContain('design source');
  expect(f.errors.join('\n')).toContain('no UI library');
});

it('checks public game UI code and rejects multiline CSS colours', async () => {
  const f = fixture();
  f.file(
    'games/cellar/public/panel.css',
    "@import '../src/ui/kit.css';\n.panel {\n background: linear-gradient(\n  #123456,\n  #abcdef\n );\n}\n",
  );
  f.commit();
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('raw hex colour');
});

it('rejects new direct colours in declared library sources while allowing token definitions', async () => {
  const f = fixture();
  f.file('games/cellar/src/ui/kit.css', '.gc-chip { color: #abcdef; }\n.gc-panel { color: #123456; }\n');
  f.commit();
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('raw hex colour');
});

it('ignores fragment links, URL anchors and issue numbers in comments', async () => {
  const f = fixture();
  f.file(
    'games/cellar/src/ui/panel.ts',
    `import './kit.css';\n// Fix #1709.\nexport const link = '<a href="#bad">Back</a>';\nexport const docs = 'https://example.test/help#bad';\n`,
  );
  f.commit();
  expect(await f.check()).toBe(0);
  f.file('pr.md', f.body.replace(/\n## UI review[\s\S]*/, ''));
  expect(await f.check()).toBe(1);
});

it('does not treat commented imports as library use', async () => {
  const f = fixture();
  f.file('games/cellar/src/ui/panel.ts', "// import './kit.css';\nexport const view = 'panel';\n");
  f.commit();
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('touch or use its declared UI library');
});

it('requires evidence for a design-only UI round', async () => {
  const f = fixture();
  f.file('games/cellar/design/screen/export.html', '<div>Design</div>');
  f.issue(['role:ui', 'design:approved'], 'Design: games/cellar/design/screen/export.html');
  f.commit();
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('UI review needs Design:');
});

it('rejects a symlink masquerading as an approved export', async () => {
  const f = fixture();
  f.file('games/cellar/src/ui/kit.css', '.gc-chip { color: #abcdef; }\n');
  symlinkSync('../../../README.md', join(f.root, 'games/cellar/design/export.html'));
  f.file('pr.md', f.body + 'Design: games/cellar/design/export.html\n');
  f.issue(['role:ui', 'design:approved'], 'Design: games/cellar/design/export.html');
  f.commit();
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('tracked regular design source');
});

it('does not count an unchanged pre-existing reference as use by new UI', async () => {
  const f = fixture();
  f.file('games/cellar/src/ui/panel.ts', `export const existing = '<div class="gc-chip"></div>';\n`);
  f.commit();
  f.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  f.file(
    'games/cellar/src/ui/panel.ts',
    `export const existing = '<div class="gc-chip"></div>';\nexport const newButton = '<button>OK</button>';\n`,
  );
  f.commit();
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('touch or use its declared UI library');
});

it('recognizes every class in a grouped component declaration', async () => {
  const f = fixture();
  f.file(
    'games/cellar/design/ui-library.json',
    JSON.stringify({
      gallery: 'design/ui/gallery.html',
      sources: ['src/ui/kit.css'],
      components: ['gc-count + gc-count-tag (counts)'],
    }),
  );
  f.git('add', 'games');
  f.git('commit', '-qm', 'grouped components');
  f.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  f.file('games/cellar/src/ui/panel.ts', `export const view = '<span class="gc-count-tag">1</span>';\n`);
  f.commit();
  expect(await f.check()).toBe(0);
  f.file('pr.md', f.body.replace(/\n## UI review[\s\S]*/, ''));
  expect(await f.check()).toBe(1);
});

it('does not confuse a JavaScript import with a similarly named stylesheet', async () => {
  const f = fixture();
  f.file('games/cellar/src/ui/panel.ts', "import './kit.js';\nexport const view = 'panel';\n");
  f.commit();
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('touch or use its declared UI library');
});

it('checks game UI paths from a game subdirectory', async () => {
  const f = fixture();
  f.file('games/cellar/src/ui/panel.ts', "export const color = '#123456';\n");
  f.commit();
  expect(await f.checkFrom(join(f.root, 'games/cellar'))).toBe(1);
  expect(f.errors.join('\n')).toContain('raw hex colour');
});

it('accepts safe dot-relative paths in library declarations', async () => {
  const f = fixture();
  f.file(
    'games/cellar/design/ui-library.json',
    JSON.stringify({
      gallery: './design/ui/gallery.html',
      sources: ['./src/ui/kit.css'],
      components: ['gc-chip'],
    }),
  );
  f.git('add', 'games');
  f.git('commit', '-qm', 'relative library paths');
  f.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  f.file('games/cellar/src/ui/panel.ts', `export const view = '<div class="gc-chip">Health</div>';\n`);
  f.commit();
  expect(await f.check()).toBe(0);
  f.file('pr.md', f.body.replace(/\n## UI review[\s\S]*/, ''));
  expect(await f.check()).toBe(1);
});

it('rejects an approved export path that escapes into an unrelated tracked file', async () => {
  const f = fixture();
  f.file('games/cellar/src/ui/panel.ts', `export const view = '<div class="gc-chip"></div>';\n`);
  f.commit();
  const source = 'games/cellar/design/../../../README.md';
  f.file('pr.md', f.body + `Design: ${source}\n`);
  f.issue(['role:ui', 'design:approved'], `Design: ${source}`);
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('design source');
});

it('detects raw UI colours in ordinary game source filenames', async () => {
  const f = fixture();
  f.file('games/cellar/src/main.ts', "import './ui/kit.css';\nctx.fillStyle = '#ff0000';\n");
  f.commit();
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('raw hex colour');
});

it('checks standalone game code and its root-level approved design', async () => {
  const f = fixture();
  f.git('mv', 'games/cellar/design', 'design');
  f.git('mv', 'games/cellar/src', 'src');
  f.file('gm.manifest.json', '{}');
  f.git('add', 'gm.manifest.json');
  f.git('commit', '-qm', 'standalone game');
  f.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  f.file('src/ui/panel.ts', `export const view = '<div class="gc-chip"></div>';\n`);
  f.file('design/screen/export.html', '<div>Approved</div>');
  f.issue(['role:ui', 'design:approved'], 'Design: ./design/screen/export.html');
  f.commit = () => {
    f.git('add', 'src', 'design');
    f.git('commit', '-qm', 'standalone ui');
  };
  f.commit();
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('UI review needs Design:');
  f.file('pr.md', f.body + 'Design: ./design/screen/export.html\n');
  expect(await f.check()).toBe(0);
});

it('recognizes added calls to a library import that was already in the file', async () => {
  const f = fixture();
  f.file(
    'games/cellar/design/ui-library.json',
    JSON.stringify({ gallery: 'design/ui/gallery.html', sources: ['src/ui/kit.ts'] }),
  );
  f.file('games/cellar/src/ui/kit.ts', 'export const makeButton = (s: string) => s;\n');
  f.file('games/cellar/src/ui/panel.ts', "import { makeButton } from './kit.js';\n");
  f.git('add', 'games');
  f.git('commit', '-qm', 'add library import');
  f.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  f.file(
    'games/cellar/src/ui/panel.ts',
    "import { makeButton } from './kit.js';\nexport const panel = makeButton('OK');\n",
  );
  f.commit();
  expect(await f.check()).toBe(0);
  f.file('pr.md', f.body.replace(/\n## UI review[\s\S]*/, ''));
  expect(await f.check()).toBe(1);
});

it('counts an added HTML stylesheet link as library reuse', async () => {
  const f = fixture();
  f.file('games/cellar/index.html', '<link rel="stylesheet" href="./src/ui/kit.css">\n');
  f.commit();
  expect(await f.check()).toBe(0);
  f.file('pr.md', f.body.replace(/\n## UI review[\s\S]*/, ''));
  expect(await f.check()).toBe(1);
});

it('checks raw colours added to declared design library sources', async () => {
  const f = fixture();
  f.file(
    'games/cellar/design/ui-library.json',
    JSON.stringify({ gallery: 'design/ui/gallery.html', sources: ['design/ui/kit.css'] }),
  );
  f.file('games/cellar/design/ui/kit.css', '.gc-chip { color: #abcdef; }\n');
  f.git('add', 'games');
  f.git('commit', '-qm', 'design library');
  f.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  f.file('games/cellar/design/ui/kit.css', '.gc-chip { color: #abcdef; }\n.gc-panel { color: #123456; }\n');
  f.commit();
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('raw hex colour');
});

it('requires review evidence for changed UI source SVGs and checks their colours', async () => {
  const f = fixture();
  f.file('games/cellar/src/ui/icon.svg', '<svg class="gc-chip" fill="#123456"></svg>\n');
  f.commit();
  f.file('pr.md', f.body.replace(/\n## UI review[\s\S]*/, ''));
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('Impeccable');
  expect(f.errors.join('\n')).toContain('raw hex colour');
});

it('requires library use and rejects added raw colours in instance SVG assets', async () => {
  const f = fixture();
  const icon = 'games/cellar/assets/pause.svg';
  f.file(icon, '<svg fill="#123456"></svg>\n');
  f.commit();

  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('touch or use its declared UI library');
  expect(f.errors.join('\n')).toContain(`raw hex colour added outside UI token definitions in ${icon}`);

  f.file(icon, '<svg class="gc-chip" fill="currentColor"></svg>\n');
  f.commit();
  expect(await f.check()).toBe(0);
});

it('accepts an SVG asset that references a declared library sprite', async () => {
  const f = fixture();
  const svg = (content: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">${content}</svg>\n`;
  f.file(
    'games/cellar/design/ui-library.json',
    JSON.stringify({ gallery: 'design/ui/gallery.html', sources: ['src/ui/sprite.svg'] }),
  );
  f.file('games/cellar/src/ui/sprite.svg', svg('<symbol id="abc"><path d="M0 0 h1 v1 z"/></symbol>'));
  f.commit();
  f.git('update-ref', 'refs/remotes/origin/main', 'HEAD');

  const icon = 'games/cellar/assets/pause.svg';
  f.file(icon, svg('<use href="../src/ui/sprite.svg#abc" fill="url(#def)"/>'));
  f.commit();
  expect(await f.check()).toBe(0);

  f.file(icon, svg('<use xlink:href=\n  "../src/ui/sprite.svg#abc"/>'));
  f.commit();
  expect(await f.check()).toBe(0);

  f.file(icon, '<s:svg xmlns:s="http://www.w3.org/2000/svg"><s:use href="../src/ui/sprite.svg#abc"/></s:svg>\n');
  f.commit();
  expect(await f.check()).toBe(0);

  f.file(icon, svg('<!-- <use href="../src/ui/sprite.svg#abc"/> --><use href="../src/ui/unrelated.svg#abc"/>'));
  f.commit();
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('touch or use its declared UI library');

  f.file(icon, svg('<use href="../src/ui/unrelated.svg#abc" xlink:href="../src/ui/sprite.svg#abc"/>'));
  f.commit();
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('touch or use its declared UI library');

  const sprite = (width: number) => `<use\n  href="../src/ui/sprite.svg#abc"\n  width="${width}"\n/>`;
  f.file(icon, svg(`${sprite(16)}\n<path d="M0 0 h1 v1 z"/>`));
  f.commit();
  f.git('update-ref', 'refs/remotes/origin/main', 'HEAD');

  f.file(icon, svg(`${sprite(24)}\n<path d="M0 0 h1 v1 z"/>`));
  f.commit();
  expect(await f.check()).toBe(0);

  f.file(icon, svg(`${sprite(16)}\n<path d="M0 0 h2 v2 z"/>`));
  f.commit();
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('touch or use its declared UI library');
});

it('requires UI review evidence when removing an obsolete SVG asset', async () => {
  const f = fixture();
  const icon = 'games/cellar/assets/obsolete.svg';
  f.file(icon, '<svg xmlns="http://www.w3.org/2000/svg"/>\n');
  f.commit();
  f.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  f.git('rm', icon);
  f.git('commit', '-qm', 'remove obsolete SVG');

  expect(await f.check()).toBe(0);

  f.file('pr.md', f.body.replace(/\n## UI review[\s\S]*/, ''));
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('Impeccable');
});

it('rejects raw SVG colours when the attribute value is on the next line', async () => {
  const f = fixture();
  const icon = 'games/cellar/assets/pause.svg';
  f.file(icon, '<svg xmlns="http://www.w3.org/2000/svg" class="gc-chip"><path fill=\n  "#123456"/></svg>\n');
  f.commit();

  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain(`raw hex colour added outside UI token definitions in ${icon}`);

  f.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  f.file(
    icon,
    '<svg xmlns="http://www.w3.org/2000/svg" class="gc-chip updated"><path fill=\n  "#123456"/></svg>\n<!-- <path fill="#abcdef"/> -->\n',
  );
  f.commit();
  expect(await f.check()).toBe(0);
});

it('distinguishes SVG CSS resource fragments from hex colours', async () => {
  const f = fixture();
  const icon = 'games/cellar/assets/pause.svg';
  f.file('games/cellar/src/ui/sprite.svg', '<svg><mask id="fade"><rect width="1" height="1"/></mask></svg>\n');
  f.commit();
  f.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  f.file(icon, '<svg class="gc-chip">\n<style>.gc-chip { mask: url(../src/ui/sprite.svg#fade); }</style>\n</svg>\n');
  f.commit();
  expect(await f.check()).toBe(0);

  f.file(
    icon,
    '<svg class="gc-chip">\n<text>url(</text>\n<style>.gc-chip { fill: url(#paint) #aabbcc; }</style>\n</svg>\n',
  );
  f.commit();
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain(`raw hex colour added outside UI token definitions in ${icon}`);
});

it.each([
  ['a multiline opening tag', '<style\n type="text/css">', '#123456'],
  ['an external URL', '<style>', 'url(//example.test/paints.svg#fade) #123456'],
])('checks SVG stylesheet paint after %s', async (_case, styleTag, paint) => {
  const f = fixture();
  const icon = 'games/cellar/assets/pause.svg';
  f.file(icon, `<svg class="gc-chip">\n${styleTag}\n.gc-chip { fill: ${paint}; }\n</style>\n</svg>\n`);
  f.commit();

  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain(`raw hex colour added outside UI token definitions in ${icon}`);
});

it('checks paint in a namespace-qualified SVG stylesheet', async () => {
  const f = fixture();
  const icon = 'games/cellar/assets/pause.svg';
  f.file(
    icon,
    '<s:svg xmlns:s="http://www.w3.org/2000/svg" class="gc-chip">\n<s:style>.gc-chip { fill: #123456; }</s:style>\n</s:svg>\n',
  );
  f.commit();

  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain(`raw hex colour added outside UI token definitions in ${icon}`);
});

it('accepts inline SVG token definitions in the declared library and checks other properties', async () => {
  const f = fixture();
  const sprite = 'games/cellar/assets/sprite.svg';
  f.file(
    'games/cellar/design/ui-library.json',
    JSON.stringify({ gallery: 'design/ui/gallery.html', sources: ['assets/sprite.svg'] }),
  );
  f.file(sprite, '<svg style="--accent: #123456; fill: var(--accent)"/>\n');
  f.commit();
  expect(await f.check()).toBe(0);

  f.file(sprite, '<svg style="--accent: #123456; fill: #abcdef"/>\n');
  f.commit();
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain(`raw hex colour added outside UI token definitions in ${sprite}`);
});

it('requires critique and approved export evidence for asset-only UI changes', async () => {
  const f = fixture();
  const exportPath = 'games/cellar/design/ui/gallery.html';
  f.file('games/cellar/assets/pause.png', 'updated image\n');
  f.commit();
  f.issue(['role:ui', 'design:approved'], `Design: ${exportPath}`);
  f.file('pr.md', f.body.replace(/\n## UI review[\s\S]*/, ''));

  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('Impeccable');
  expect(f.errors.join('\n')).toContain('UI review needs Design:');

  f.file('pr.md', `${f.body}Design: ${exportPath}\n`);
  expect(await f.check()).toBe(0);

  f.issue(['role:visual']);
  f.file('pr.md', f.body.replace(/\n## UI review[\s\S]*/, ''));
  expect(await f.check()).toBe(0);
});

it('does not confuse compound CSS selectors for colours', async () => {
  const f = fixture();
  f.file('games/cellar/src/ui/panel.ts', "import './kit.css';\ndocument.querySelector('#feed input');\n");
  f.commit();
  expect(await f.check()).toBe(0);
  f.file('pr.md', f.body.replace(/\n## UI review[\s\S]*/, ''));
  expect(await f.check()).toBe(1);
});

it('requires UI review notes for a design-document-only round', async () => {
  const f = fixture();
  f.file('games/cellar/design/ui/README.md', 'Design direction.\n');
  f.commit();
  f.file('pr.md', f.body.replace(/\n## UI review[\s\S]*/, ''));
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('Impeccable');
});

it('checks standalone UI code outside conventional source folders', async () => {
  const f = fixture();
  f.git('mv', 'games/cellar/design', 'design');
  f.git('mv', 'games/cellar/src', 'src');
  f.file('gm.manifest.json', '{}');
  f.git('add', 'gm.manifest.json');
  f.git('commit', '-qm', 'standalone game');
  f.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  f.file('ui/menu.ts', "import '../src/ui/kit.css';\nconst color = '#abcdef';\n");
  f.git('add', 'ui');
  f.git('commit', '-qm', 'standalone menu');
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('raw hex colour');
});

it('does not count a type-only import as UI library use', async () => {
  const f = fixture();
  f.file(
    'games/cellar/design/ui-library.json',
    JSON.stringify({ gallery: 'design/ui/gallery.html', sources: ['src/ui/kit.ts'] }),
  );
  f.file('games/cellar/src/ui/kit.ts', 'export type ButtonConfig = string;\n');
  f.git('add', 'games');
  f.git('commit', '-qm', 'library types');
  f.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  f.file(
    'games/cellar/src/ui/panel.ts',
    "import type { ButtonConfig } from './kit.js';\nexport const panel = '<button>OK</button>';\n",
  );
  f.commit();
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('touch or use its declared UI library');
});

it('checks colours in the declared gallery as well as library sources', async () => {
  const f = fixture();
  f.file('games/cellar/design/ui/gallery.html', '<div class="gc-chip"></div>\n<div style="color: #123456">New</div>\n');
  f.commit();
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('raw hex colour');
});

it('does not lose added lines after a JavaScript increment', async () => {
  const f = fixture();
  f.file('games/cellar/src/ui/panel.ts', "import './kit.css';\n++tick;\nctx.fillStyle = '#ff0000';\n");
  f.commit();
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('raw hex colour');
});

it('recognizes a JSX component imported using its JavaScript output extension', async () => {
  const f = fixture();
  f.file(
    'games/cellar/design/ui-library.json',
    JSON.stringify({ gallery: 'design/ui/gallery.html', sources: ['src/ui/kit.tsx'] }),
  );
  f.file('games/cellar/src/ui/kit.tsx', 'export const Button = () => null;\n');
  f.file('games/cellar/src/ui/panel.tsx', "import { Button } from './kit.js';\n");
  f.git('add', 'games');
  f.git('commit', '-qm', 'tsx library import');
  f.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  f.file('games/cellar/src/ui/panel.tsx', "import { Button } from './kit.js';\nexport const panel = <Button />;\n");
  f.commit();
  expect(await f.check()).toBe(0);
  f.file('pr.md', f.body.replace(/\n## UI review[\s\S]*/, ''));
  expect(await f.check()).toBe(1);
});

it('checks standalone external forks without a game manifest or library', async () => {
  const f = fixture(false);
  f.file('engine/main.ts', 'export const game = true;\n');
  f.git('add', 'engine');
  f.git('commit', '-qm', 'external fork');
  f.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  f.file('ui/menu.ts', 'export const menu = true;\n');
  f.git('add', 'ui');
  f.git('commit', '-qm', 'external ui');
  f.file('pr.md', f.body.replace(/\n## UI review[\s\S]*/, ''));
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('Impeccable');
});

it('does not mistake a numeric bitmask for a UI colour', async () => {
  const f = fixture();
  f.file('games/cellar/src/ui/panel.ts', "import './kit.css';\nexport const UINT32_MASK = 0xffffffff;\n");
  f.commit();
  expect(await f.check()).toBe(0);
  f.file('pr.md', f.body.replace(/\n## UI review[\s\S]*/, ''));
  expect(await f.check()).toBe(1);
});

it('detects numeric colours passed to common drawing APIs', async () => {
  const f = fixture();
  f.file('games/cellar/src/ui/panel.ts', "import './kit.css';\nthis.add.rectangle(10, 10, 30, 20, 0xff0000);\n");
  f.commit();
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('raw hex colour');
});

it('detects numeric colours in multiline drawing calls', async () => {
  const f = fixture();
  f.file(
    'games/cellar/src/ui/panel.ts',
    "import './kit.css';\nthis.add.rectangle(\n  10, 10, 30, 20,\n  0xff0000,\n);\n",
  );
  f.commit();
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('raw hex colour');
});

it('recognizes updates to existing elements bound to declared components', async () => {
  const f = fixture();
  f.file('games/cellar/src/ui/panel.ts', "const chip = document.querySelector('.gc-chip');\n");
  f.git('add', 'games');
  f.git('commit', '-qm', 'bind library element');
  f.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  f.file(
    'games/cellar/src/ui/panel.ts',
    "const chip = document.querySelector('.gc-chip');\nchip.textContent = 'Health';\n",
  );
  f.commit();
  expect(await f.check()).toBe(0);
  f.file('pr.md', f.body.replace(/\n## UI review[\s\S]*/, ''));
  expect(await f.check()).toBe(1);
});

it('fails closed for standalone source when ticket labels cannot be read', async () => {
  const f = fixture(false);
  f.file('engine/main.ts', 'export const game = true;\n');
  f.git('add', 'engine');
  f.git('commit', '-qm', 'external game source');
  f.file('bin/gh', '#!/bin/sh\necho unavailable >&2\nexit 1\n');
  expect(await f.check()).toBe(1);
  expect(f.errors.join('\n')).toContain('Could not read linked ticket labels');
});

it('does not treat HTML style selectors as raw colours', async () => {
  const f = fixture();
  f.file(
    'games/cellar/design/ui/gallery.html',
    '<style>#dead { display: grid; }</style>\n<div class="gc-chip"></div>\n',
  );
  f.commit();
  expect(await f.check()).toBe(0);
  f.file('pr.md', f.body.replace(/\n## UI review[\s\S]*/, ''));
  expect(await f.check()).toBe(1);
});
