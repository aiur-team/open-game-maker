import { afterEach, expect, it, vi } from 'vitest';
import { navigateAssetFrame } from './asset-navigate.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it('posts a private proof after the initial blank load', async () => {
  const sent: { action: string; target: string; method: string; proof: string }[] = [];
  vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(function (this: HTMLFormElement) {
    // jsdom does not fire formdata while constructing FormData as browsers do.
    const data = new FormData(this);
    this.dispatchEvent(Object.assign(new Event('formdata'), { formData: data }));
    sent.push({
      action: this.action,
      target: this.target,
      method: this.method,
      proof: String(data.get('proof')),
    });
  });
  const frame = document.createElement('iframe');
  Object.defineProperty(frame, 'sandbox', { value: { contains: (value: string) => value === 'allow-scripts' } });
  const navigation = navigateAssetFrame(frame, {
    gamesOrigin: 'https://games.example.test',
    gameId: 'game',
    buildId: 'build',
    params: new URLSearchParams({ seed: '42' }),
  });
  expect(sent).toEqual([]);
  document.body.append(frame);
  frame.dispatchEvent(new Event('load'));
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]).toEqual({
    action: 'https://games.example.test/frame-bootstrap/game/build/index.html?seed=42&appRuntime=1',
    target: frame.name,
    method: 'post',
    proof: expect.stringMatching(/^[0-9a-f]{32}$/u),
  });
  expect(sent[0]!.action).not.toContain(sent[0]!.proof);
  expect(document.querySelector('form')).toBeNull();
  navigation.dispose();
  expect(await navigation.connected).toBe(false);
});

it('does not submit after disposal and rejects invalid origins', async () => {
  const submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => undefined);
  const frame = document.createElement('iframe');
  Object.defineProperty(frame, 'sandbox', { value: { contains: (value: string) => value === 'allow-scripts' } });
  expect(() =>
    navigateAssetFrame(frame, { gamesOrigin: 'https://evil.example/path', gameId: 'g', buildId: 'b' }),
  ).toThrow('invalid games origin');
  const navigation = navigateAssetFrame(frame, {
    gamesOrigin: 'https://games.example.test',
    gameId: 'g',
    buildId: 'b',
  });
  navigation.dispose();
  frame.dispatchEvent(new Event('load'));
  await Promise.resolve();
  expect(submit).not.toHaveBeenCalled();
  expect(await navigation.connected).toBe(false);
});
