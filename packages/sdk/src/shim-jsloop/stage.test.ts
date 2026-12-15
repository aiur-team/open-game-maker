// @vitest-environment node
import { createHash } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { signalDrift, signalStorage, sourceDir } from './fixture/config.js';
import { jsloopStage } from './stage.js';

let scratch: string;
beforeEach(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'ogm-jsloop-test-'));
});
afterEach(async () => {
  await rm(scratch, { recursive: true, force: true });
});

async function fixture() {
  return signalDrift(join(scratch, 'out'));
}

describe('Node-only JS-loop stage', () => {
  it('bundles the exact declared entry and writes reproducible notices and digests', async () => {
    const { config, pins } = await fixture();
    const staged = await jsloopStage.stage(config, pins);
    expect(staged.outputs.map(({ path }) => path)).toEqual([
      'index.html',
      'jsloop.boot.js',
      'jsloop.game.js',
      'jsloop.stage.json',
      'manifest.json',
      'NOTICE.md',
      'screen.css',
    ]);
    for (const { path, sha256 } of staged.outputs) {
      expect(
        createHash('sha256')
          .update(await readFile(join(config.outputDir, path)))
          .digest('hex'),
      ).toBe(sha256);
    }
    const receipt = JSON.parse(await readFile(join(config.outputDir, 'jsloop.stage.json'), 'utf8'));
    expect(receipt).toMatchObject({
      upstreamVersion: pins.upstreamVersion,
      moduleSources: ['game.js'],
      notices: ['NOTICE.md'],
    });
    expect(receipt.outputs).toHaveLength(6);
    expect(JSON.parse(await readFile(join(config.outputDir, 'manifest.json'), 'utf8'))).toMatchObject({
      title: 'Signal Drift',
      saves: false,
      inputs: { actions: { left: 'button', launch: 'button' } },
    });
    const repeated = await jsloopStage.stage({ ...config, outputDir: join(scratch, 'second') }, pins);
    expect(repeated).toEqual(staged);
    const html = await readFile(join(config.outputDir, 'index.html'), 'utf8');
    expect(html).toContain('Signal Drift');
    expect(html).toContain('src="./jsloop.boot.js"');
    expect(html).not.toContain('src="./game.js"');
    const entry = await readFile(join(config.outputDir, 'jsloop.game.js'), 'utf8');
    expect(entry).toContain('.clock.requestAnimationFrame');
    expect(entry).toContain('.afterDraw');
  }, 30_000);

  it('stages a checked module worker and rewrites root-relative original shell links', async () => {
    const source = join(scratch, 'source');
    await cp(sourceDir, source, { recursive: true });
    const html = (await readFile(join(source, 'index.html'), 'utf8'))
      .replace('href="./screen.css"', 'href="/screen.css"')
      .replace('src="./game.js"', 'src="/game.js"')
      .replace('</body>', '<a href="https://example.invalid">Credits</a></body>');
    await writeFile(join(source, 'index.html'), html);
    const game =
      (await readFile(join(source, 'game.js'), 'utf8')) +
      '\nnew Worker(new URL("./terrain.js", import.meta.url), { type: "module" });\n';
    await writeFile(join(source, 'game.js'), game);
    const worker = Buffer.from('self.onmessage = (event) => self.postMessage(event.data);');
    await writeFile(join(source, 'terrain.js'), worker);
    const { config, pins } = await signalDrift(join(scratch, 'out'), source);
    pins.inputs.push({ path: 'terrain.js', sha256: createHash('sha256').update(worker).digest('hex') });
    const [profile] = config.transforms;
    const stagedConfig = {
      ...config,
      workers: { terrain: 'terrain.js' },
      omitLinks: ['https://example.invalid'],
      transforms: [{ ...profile!, expect: { ...profile!.expect, worker: 1 }, workers: { './terrain.js': 'terrain' } }],
    };
    await expect(jsloopStage.stage({ ...stagedConfig, workers: { terrain: 'other.js' } }, pins)).rejects.toThrow(
      'worker path does not match its declared entry',
    );
    await writeFile(join(source, 'terrain.ts'), worker);
    await expect(
      jsloopStage.stage(stagedConfig, {
        ...pins,
        inputs: pins.inputs.map((pin) => (pin.path === 'terrain.js' ? { ...pin, path: 'terrain.ts' } : pin)),
      }),
    ).rejects.toThrow('input is missing a source pin: terrain.js');
    const result = await jsloopStage.stage(stagedConfig, pins);
    const output = await readFile(join(config.outputDir, 'index.html'), 'utf8');
    expect(output).toContain('href="./screen.css"');
    expect(output).toContain('<a>Credits</a>');
    const code = await readFile(join(config.outputDir, 'jsloop-worker-terrain.js'));
    expect(result.outputs).toContainEqual({
      path: 'jsloop-worker-terrain.js',
      sha256: createHash('sha256').update(code).digest('hex'),
    });
    expect(await readFile(join(config.outputDir, 'jsloop.game.js'), 'utf8')).toContain('.worker("terrain"');
  }, 30_000);
});

describe('Node-only JS-loop stage', () => {
  it('emits the shared imported-save contract for a declared storage profile', async () => {
    const { config, pins } = await signalDrift(join(scratch, 'out'), sourceDir, true);
    await jsloopStage.stage({ ...config, manifest: { ...config.manifest, manualSaveSlots: true } }, pins);
    expect(JSON.parse(await readFile(join(config.outputDir, 'manifest.json'), 'utf8'))).toMatchObject({
      saves: true,
      manualSaveSlots: false,
      saveSchema: signalStorage.saveSchemaVersion,
      importedSave: signalStorage.compatibility,
    });
  }, 30_000);

  it('fails before publishing an unexpected or changed source pin', async () => {
    const { config, pins } = await fixture();
    await expect(
      jsloopStage.stage(config, {
        ...pins,
        inputs: pins.inputs.map((item) => (item.path === 'game.js' ? { ...item, sha256: '0'.repeat(64) } : item)),
      }),
    ).rejects.toThrow('digest mismatch: game.js');
    await expect(
      jsloopStage.stage(config, { ...pins, inputs: [...pins.inputs, { path: '../game.js', sha256: '0'.repeat(64) }] }),
    ).rejects.toThrow('invalid or duplicate input pin');
    await expect(readFile(join(config.outputDir, 'index.html'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('rejects symlinked native files and a changed transform count', async () => {
    const { config, pins } = await fixture();
    const source = join(scratch, 'source');
    await cp(sourceDir, source, { recursive: true });
    await rm(join(source, 'game.js'));
    await symlink(join(sourceDir, 'game.js'), join(source, 'game.js'));
    await expect(jsloopStage.stage({ ...config, sourceDir: source }, pins)).rejects.toThrow('regular, contained');
    const [profile] = config.transforms;
    await expect(
      jsloopStage.stage(
        { ...config, transforms: [{ ...profile!, expect: { ...profile!.expect, requestAnimationFrame: 3 } }] },
        pins,
      ),
    ).rejects.toThrow('requestAnimationFrame expected 3 sites, found 2');
    await expect(readFile(join(config.outputDir, 'index.html'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
