import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { renderPage } from './build.js';

it('leaves the previous bundle untouched when a new Command has invalid audio', () => {
  const root = mkdtempSync(join(tmpdir(), 'review-incomplete-'));
  try {
    const output = join(root, 'output');
    const state = join(root, 'state');
    mkdirSync(output);
    mkdirSync(state);
    writeFileSync(join(output, 'index.html'), 'previous page');
    writeFileSync(join(output, 'bundle.json'), 'previous bundle');
    const command = {
      decision_id: 'dec_ab',
      question: 'Which music?',
      created_at: '2026-12-02T00:00:00Z',
      ticket: { identifier: 9 },
      options: [
        {
          id: 'a',
          label: 'A',
          media: [{ kind: 'audio', locator: { kind: 'url', value: 'https://example.invalid/a.mp3' } }],
        },
        { id: 'b', label: 'B', media: [] },
      ],
    };
    const aiur = join(root, 'aiur');
    writeFileSync(
      aiur,
      `#!${process.execPath}\nif(process.argv.includes('--filter')) console.log('Commands captured\\ndec_ab Needs you'); else console.log(${JSON.stringify(JSON.stringify({ data: { selected: command } }))});\n`,
    );
    chmodSync(aiur, 0o755);
    const gh = join(root, 'gh');
    writeFileSync(
      gh,
      `#!${process.execPath}\nconsole.log(process.argv.includes('labels') ? '{"labels":[]}' : '[]');\n`,
    );
    chmodSync(gh, 0o755);
    const inventory = join(root, 'inventory.json');
    writeFileSync(inventory, '[]');
    const config = join(root, 'config.json');
    writeFileSync(
      config,
      JSON.stringify({
        sources: [{ key: 'core', checkout: root, repository: 'example/repo', aiur, gh, decideRepo: 'core' }],
        mediaRoots: [root],
        output,
        state,
        artifactUrl: 'https://example.invalid/artifact',
        initialPublished: inventory,
      }),
    );
    expect(() => execFileSync(process.execPath, [resolve('src/cli.ts'), 'build', config], { stdio: 'pipe' })).toThrow(
      'Command dec_ab',
    );
    expect(readFileSync(join(output, 'index.html'), 'utf8')).toBe('previous page');
    expect(readFileSync(join(output, 'bundle.json'), 'utf8')).toBe('previous bundle');
    expect(existsSync(join(state, 'pending.json'))).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);

it('keeps a historical card while its private repair is pending', () => {
  const root = mkdtempSync(join(tmpdir(), 'review-repair-'));
  try {
    const output = join(root, 'output');
    const state = join(root, 'state');
    mkdirSync(output);
    mkdirSync(state);
    writeFileSync(join(output, 'index.html'), 'previous page');
    writeFileSync(
      join(state, 'cards.json'),
      JSON.stringify([
        {
          key: 'dec_ab',
          repo: 'core',
          ticket: 9,
          decision: 'dec_ab',
          title: 'Music?',
          at: '2026-11-30T00:00:00Z',
          mode: 'review',
          shared: [{ kind: 'img', src: 'https://example.invalid/old.png' }],
          options: [],
        },
      ]),
    );
    const command = {
      decision_id: 'dec_ab',
      version: 2,
      question: 'Music?',
      created_at: '2026-11-30T00:00:00Z',
      ticket: { identifier: 9 },
      options: [
        {
          id: 'a',
          label: 'A',
          media: [{ kind: 'audio', locator: { kind: 'url', value: 'https://example.invalid/a.mp3' } }],
        },
        { id: 'b', label: 'B', media: [] },
      ],
    };
    const aiur = join(root, 'aiur');
    writeFileSync(
      aiur,
      `#!${process.execPath}\nif(process.argv.includes('--filter')) console.log('Commands captured\\ndec_ab Needs you'); else console.log(${JSON.stringify(JSON.stringify({ data: { selected: command } }))});\n`,
    );
    chmodSync(aiur, 0o755);
    const gh = join(root, 'gh');
    writeFileSync(gh, `#!${process.execPath}\nconsole.log('[]');\n`);
    chmodSync(gh, 0o755);
    const inventory = join(root, 'inventory.json');
    writeFileSync(inventory, '[]');
    const config = join(root, 'config.json');
    const source = {
      key: 'core',
      checkout: root,
      repository: 'example/repo',
      aiur,
      gh,
      decideRepo: 'core',
      repair: '',
    };
    const settings = {
      sources: [source],
      mediaRoots: [root],
      output,
      state,
      artifactUrl: 'https://example.invalid/artifact',
      initialPublished: inventory,
    };
    writeFileSync(config, JSON.stringify(settings));
    expect(() => execFileSync(process.execPath, [resolve('src/cli.ts'), 'build', config], { stdio: 'pipe' })).toThrow(
      'Cannot route repair',
    );
    expect(readFileSync(join(output, 'index.html'), 'utf8')).toBe('previous page');
    expect(JSON.parse(readFileSync(join(state, 'quarantined-commands.json'), 'utf8'))[0]).toMatchObject({
      decision: 'dec_ab',
      version: 2,
      ticket: 9,
    });
    const repair = join(root, 'repair');
    writeFileSync(
      repair,
      `#!${process.execPath}\nconst x=JSON.parse(process.argv[2]); if(x.message_id!=='review-media:dec_ab:2') process.exit(1); console.log('{"status":"accepted"}');\n`,
    );
    chmodSync(repair, 0o755);
    source.repair = repair;
    writeFileSync(config, JSON.stringify(settings));
    expect(() => execFileSync(process.execPath, [resolve('src/cli.ts'), 'build', config], { stdio: 'pipe' })).toThrow(
      'Repair for Command dec_ab is pending',
    );
    expect(readFileSync(join(output, 'index.html'), 'utf8')).toBe('previous page');
    expect(existsSync(join(state, 'pending.json'))).toBe(false);
    writeFileSync(aiur, `#!${process.execPath}\nconsole.log('Commands captured');\n`);
    execFileSync(process.execPath, [resolve('src/cli.ts'), 'build', config], { stdio: 'pipe' });
    expect(existsSync(join(state, 'pending.json'))).toBe(true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 120000);

it('restores media for a recent answered card on the first build', () => {
  const root = mkdtempSync(join(tmpdir(), 'review-migration-'));
  try {
    const state = join(root, 'state');
    const legacy = join(root, 'legacy');
    mkdirSync(state);
    mkdirSync(legacy);
    writeFileSync(join(legacy, 'old.jpg'), 'snapshot');
    const card = {
      key: 'old',
      repo: 'core',
      ticket: 0,
      decision: '',
      title: 'Old review',
      at: '',
      mode: 'review' as const,
      shared: [{ kind: 'img' as const, src: 'm/old.jpg' }],
      options: [],
    };
    const page = join(root, 'old.html');
    writeFileSync(page, renderPage(readFileSync(resolve('src/page.html'), 'utf8'), [card]));
    writeFileSync(join(state, 'picks-at.json'), JSON.stringify({ old: Date.now() }));
    const inventory = join(root, 'inventory.json');
    writeFileSync(inventory, '[]');
    const config = join(root, 'config.json');
    const output = join(root, 'output');
    writeFileSync(
      config,
      JSON.stringify({
        sources: [],
        mediaRoots: [legacy],
        output,
        state,
        artifactUrl: 'https://example.invalid',
        initialPublished: inventory,
        initialPage: page,
        legacyMedia: legacy,
      }),
    );
    execFileSync(process.execPath, [resolve('src/cli.ts'), 'build', config]);
    expect(readFileSync(join(output, 'm/old.jpg'), 'utf8')).toBe('snapshot');
    expect(JSON.parse(readFileSync(join(output, 'bundle.json'), 'utf8')).files['m/old.jpg']).toBe('m/old.jpg');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);

it('builds a publish bundle, records a version, and relays picks once', () => {
  const root = mkdtempSync(join(tmpdir(), 'review-cli-'));
  try {
    const bin = join(root, 'bin');
    const assets = join(root, 'assets');
    const out = join(root, 'out');
    const state = join(root, 'state');
    mkdirSync(bin);
    mkdirSync(assets);
    const image = join(assets, 'sample.png');
    writeFileSync(image, 'image bytes');
    const executable = (name: string, code: string) => {
      const path = join(bin, name);
      writeFileSync(path, `#!${process.execPath}\n${code}\n`);
      chmodSync(path, 0o755);
      return path;
    };
    const command = {
      decision_id: 'dec_ab',
      version: 1,
      question: 'Which one?',
      context: {
        long_context_markdown:
          '<!-- gm-choice-kind:gameplay -->\n<!-- gm-play-link:https://example.invalid/play/demo?build=fixture&scenario=new -->',
      },
      created_at: '2026-11-26T00:00:00Z',
      ticket: { identifier: '9' },
      media: [{ locator: { kind: 'path', value: image } }],
      options: [{ id: 'yes', label: 'Yes' }],
    };
    const closed = join(root, 'closed');
    const aiur = executable(
      'aiur',
      `import { existsSync } from 'node:fs'; if(process.argv.includes('--filter')) console.log(existsSync(${JSON.stringify(closed)}) ? 'Commands captured' : 'Commands captured\\ndec_ab Needs you'); else console.log(${JSON.stringify(JSON.stringify({ data: { selected: command } }))});`,
    );
    const gh = executable('gh', `console.log(process.argv.includes('labels') ? '{"labels":[]}' : '[]');`);
    const log = join(root, 'sent');
    const fail = join(root, 'fail');
    const decide = executable(
      'decide',
      `import { appendFileSync, existsSync } from 'node:fs'; if (existsSync(${JSON.stringify(fail)})) process.exit(1); appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2))+'\\n');`,
    );
    const message = executable(
      'message',
      `import { appendFileSync } from 'node:fs'; appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2))+'\\n');`,
    );
    const ffmpeg = executable(
      'ffmpeg',
      `import { copyFileSync } from 'node:fs'; const a=process.argv; copyFileSync(a[a.indexOf('-i')+1],a.at(-1));`,
    );
    const playGate = executable(
      'play-gate',
      `console.log(JSON.stringify({url:process.argv[4],browser:'webkit',verdict:'pass',sessionRole:'qa',sessionVerified:true,durationMs:60000,generation:'00000000-0000-0000-0000-000000000000',viewport:{width:390,height:844,deviceScaleFactor:3,hasTouch:true}}));`,
    );
    const config = join(root, 'config.json');
    const inventory = join(root, 'inventory.json');
    const feed = join(root, 'rounds.jsonl');
    writeFileSync(inventory, '[]');
    writeFileSync(
      feed,
      [
        JSON.stringify({ key: 'extra', title: 'Extra', image, preview_url: 'https://example.invalid/live/demo/12' }),
        JSON.stringify({ key: 'legacy', title: 'Legacy', image, play: 'https://example.invalid/legacy' }),
      ].join('\n'),
    );
    const playLinks = join(root, 'play-links.json');
    writeFileSync(
      playLinks,
      JSON.stringify({
        dec_ab: 'https://example.invalid/play/demo?build=fixture&scenario=old',
        'pack-rounds-extra': 'https://example.invalid/old',
        'pack-rounds-legacy': 'https://example.invalid/mapped',
      }),
    );
    writeFileSync(
      config,
      JSON.stringify({
        sources: [{ key: 'core', checkout: root, repository: 'example/repo', aiur, gh, decideRepo: 'core' }],
        mediaRoots: [assets],
        feeds: { rounds: feed },
        playLinks,
        playGate: {
          command: playGate,
          origins: ['https://example.invalid'],
          storageState: '/private/qa.json',
          liveStorageState: '/private/live.json',
        },
        output: out,
        state,
        artifactUrl: 'https://example.invalid/artifact',
        decide,
        message,
        ffmpeg,
        initialPublished: inventory,
      }),
    );
    const cli = resolve('src/cli.ts');
    const run = (...args: string[]) =>
      execFileSync(process.execPath, [cli, ...args], {
        encoding: 'utf8',
      });
    run('build', config);
    expect(() => run('build', config)).toThrow();
    const bundle = JSON.parse(readFileSync(join(out, 'bundle.json'), 'utf8')) as { files: Record<string, string> };
    expect(Object.keys(bundle.files)).toHaveLength(1);
    expect(readFileSync(join(out, 'index.html'), 'utf8')).toContain('Which one?');
    expect(readFileSync(join(out, 'index.html'), 'utf8')).toContain(
      'https://example.invalid/play/demo?build=fixture&scenario=new',
    );
    expect(readFileSync(join(out, 'index.html'), 'utf8')).not.toContain(
      'https://example.invalid/play/demo?build=fixture&scenario=old',
    );
    expect(readFileSync(join(out, 'index.html'), 'utf8')).toContain(
      'https://example.invalid/live/demo/12?generation=00000000-0000-0000-0000-000000000000',
    );
    expect(readFileSync(join(out, 'index.html'), 'utf8')).not.toContain('https://example.invalid/old');
    expect(readFileSync(join(out, 'index.html'), 'utf8')).toContain('https://example.invalid/mapped');
    expect(readFileSync(join(out, 'index.html'), 'utf8')).not.toContain('https://example.invalid/legacy');
    run('record', config, 'version-1');
    run('build', config);
    expect(JSON.parse(readFileSync(join(out, 'bundle.json'), 'utf8')).files).toEqual({});
    run('record', config, 'version-2');
    const picks = join(root, 'picks.json');
    const at = Date.now();
    writeFileSync(
      picks,
      JSON.stringify({
        dec_ab: { at, repo: 'core', ticket: 9, decision: 'dec_ab', choice: 'yes', label: 'Yes' },
        'pack-rounds-extra': { at, repo: 'core', ticket: 0, decision: '', choice: 'like', label: 'Like' },
      }),
    );
    writeFileSync(fail, '');
    expect(() => run('relay', config, picks)).toThrow();
    expect(readFileSync(log, 'utf8').trim().split('\n')).toHaveLength(1);
    expect(readFileSync(join(state, 'relay-pending.json'), 'utf8')).toContain('dec_ab');
    rmSync(fail);
    writeFileSync(picks, '[]');
    run('relay', config, picks);
    expect(JSON.parse(readFileSync(join(state, 'relay-pending.json'), 'utf8'))).toEqual({});
    expect(existsSync(join(state, 'design-overrides.jsonl'))).toBe(false);
    run('relay', config, picks);
    expect(readFileSync(log, 'utf8').trim().split('\n')).toHaveLength(2);
    // A legacy key-only ledger is bound to its imported historical pick,
    // then a later answer for that card can be delivered.
    writeFileSync(join(state, 'relayed.txt'), 'pack-rounds-extra\n');
    writeFileSync(join(state, 'baselines.json'), '{}');
    const oldPick = { at, repo: 'core', ticket: 0, decision: '', choice: 'like', label: 'Like' };
    writeFileSync(picks, JSON.stringify({ 'pack-rounds-extra': oldPick }));
    expect(() => run('relay', config, picks)).toThrow();
    const initialPicks = join(root, 'historical.json');
    writeFileSync(initialPicks, readFileSync(picks));
    const configData = JSON.parse(readFileSync(config, 'utf8')) as Record<string, unknown>;
    writeFileSync(config, JSON.stringify({ ...configData, initialPicks }));
    run('relay', config, picks);
    expect(readFileSync(log, 'utf8').trim().split('\n')).toHaveLength(2);
    expect(JSON.parse(readFileSync(join(state, 'baselines.json'), 'utf8'))['pack-rounds-extra'].at).toBe(at);
    writeFileSync(picks, JSON.stringify({ 'pack-rounds-extra': { ...oldPick, at: at + 1 } }));
    run('relay', config, picks);
    expect(readFileSync(log, 'utf8').trim().split('\n')).toHaveLength(3);
    const cardFile = join(state, 'cards.json');
    const cards = JSON.parse(readFileSync(cardFile, 'utf8')) as unknown[];
    const multi = {
      key: 'multi',
      repo: 'core',
      ticket: 0,
      decision: '',
      title: 'Multi',
      at: '',
      mode: 'multi',
      shared: [],
      options: [],
      groups: ['a', 'b'].map((id) => ({ id, label: id, media: [], options: [{ id: 'yes', label: 'Yes', media: [] }] })),
    };
    writeFileSync(cardFile, JSON.stringify([...cards, multi]));
    const partial = { at, repo: 'core', ticket: 0, decision: '', choice: { a: 'yes' }, label: 'A' };
    writeFileSync(picks, JSON.stringify({ multi: partial }));
    run('relay', config, picks);
    expect(readFileSync(log, 'utf8').trim().split('\n')).toHaveLength(3);
    expect(JSON.parse(readFileSync(join(state, 'picks-at.json'), 'utf8')).multi).toBeUndefined();
    writeFileSync(picks, JSON.stringify({ multi: { ...partial, at: at + 2, choice: { a: 'yes', b: 'yes' } } }));
    run('relay', config, picks);
    expect(readFileSync(log, 'utf8').trim().split('\n')).toHaveLength(4);
    writeFileSync(cardFile, JSON.stringify(cards));
    writeFileSync(closed, '');
    run('build', config);
    expect(readFileSync(join(out, 'index.html'), 'utf8')).toContain('Which one?');
    run('record', config, 'version-3');
    writeFileSync(join(state, 'picks-at.json'), JSON.stringify({ dec_ab: Date.now() - 600_001 }));
    run('build', config);
    expect(readFileSync(join(out, 'index.html'), 'utf8')).not.toContain('Which one?');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 180_000);

it('keeps a playable ticket card when a duplicate command is blocked', () => {
  const root = mkdtempSync(join(tmpdir(), 'review-blocked-'));
  try {
    const image = join(root, 'still.png');
    writeFileSync(image, 'image');
    const executable = (name: string, code: string) => {
      const path = join(root, name);
      writeFileSync(path, `#!${process.execPath}\n${code}\n`);
      chmodSync(path, 0o755);
      return path;
    };
    const command = {
      decision_id: 'dec_ab',
      question: 'Blocked decision',
      created_at: '2026-12-02T00:00:00Z',
      ticket: { identifier: '12' },
      context: { long_context_markdown: '<!-- gm-audience:creator -->\n<!-- gm-choice-kind:gameplay -->' },
      media: [{ locator: { kind: 'path', value: image } }],
      options: [{ id: 'yes', label: 'Yes' }],
    };
    const aiur = executable(
      'aiur',
      `if(process.argv.includes('--filter')) console.log('Commands captured\\ndec_ab Needs you'); else console.log(${JSON.stringify(JSON.stringify({ data: { selected: command } }))});`,
    );
    const issue = {
      number: 12,
      title: 'Playable ticket',
      body: `Play: https://example.test/play/demo?build=fixture\n${image}`,
      author: { login: 'worker' },
      labels: [{ name: 'role:gameplay' }],
      updatedAt: '2026-12-02T00:00:00Z',
    };
    const gh = executable(
      'gh',
      `if(process.argv.includes('list') && process.argv.includes('issue')) console.log(${JSON.stringify(JSON.stringify([issue]))}); else if(process.argv.includes('comments')) console.log('{"comments":[]}'); else if(process.argv.includes('labels')) console.log('{"labels":[]}'); else console.log('[]');`,
    );
    const ffmpeg = executable(
      'ffmpeg',
      `import { copyFileSync } from 'node:fs'; const a=process.argv; copyFileSync(a[a.indexOf('-i')+1],a.at(-1));`,
    );
    const playGate = executable(
      'play-gate',
      `console.log(JSON.stringify({url:process.argv[4],browser:'webkit',verdict:'pass',sessionRole:'qa',sessionVerified:true,durationMs:60000,generation:'00000000-0000-0000-0000-000000000000',viewport:{width:390,height:844,deviceScaleFactor:3,hasTouch:true}}));`,
    );
    const inventory = join(root, 'inventory.json');
    writeFileSync(inventory, '[]');
    const config = join(root, 'config.json');
    writeFileSync(
      config,
      JSON.stringify({
        sources: [
          {
            key: 'core',
            checkout: root,
            repository: 'example/repo',
            aiur,
            gh,
            decideRepo: 'core',
            trustedAuthors: ['worker'],
          },
        ],
        mediaRoots: [root],
        playGate: { command: playGate, origins: ['https://example.test'], storageState: '/private/qa.json' },
        output: join(root, 'out'),
        state: join(root, 'state'),
        artifactUrl: 'https://example.test',
        decide: gh,
        message: gh,
        initialPublished: inventory,
        ffmpeg,
      }),
    );
    execFileSync(process.execPath, [resolve('src/cli.ts'), 'build', config]);
    const page = readFileSync(join(root, 'out/index.html'), 'utf8');
    expect(page).toContain('Playable ticket');
    expect(page).toContain('https://example.test/play/demo?build=fixture');
    expect(page).not.toContain('Blocked decision');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);
