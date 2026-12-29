import { describe, expect, it } from 'vitest';

/* Plain scripts without types; the checks below pin what each one must answer. */
const script = (name: string) => new URL(`../../skills/gm-qa/scripts/${name}`, import.meta.url).href;
const { keyboardIn, placesOf } = await import(script('phone.mjs'));
const { exitCode, judgeChange } = await import(script('walk.mjs'));

const node = (id: string, name: string, bounds: string, app = 'com.google.android.inputmethod.latin') =>
  `<node index="0" text="" resource-id="${id && `${app}:id/${id}`}" package="${app}" content-desc="${name}" bounds="${bounds}" />`;
const screen = [
  node('url_bar', 'j', '[0,0][10,10]', 'com.android.chrome'),
  node('key_pos_header_access_points_menu', 'Open features menu', '[4,1002][88,1090]'),
  node('softkey_holder_fixed_candidates', '', '[88,1002][632,1090]'),
  node('', 'jhon', '[88,1002][262,1090]'),
  node('', 'John', '[262,1002][457,1090]'),
  node('key_pos_header_power_key', 'Use voice typing', '[632,1002][716,1090]'),
  node('key_pos_1_6', 'J', '[465,1207][536,1308]'),
  node('key_pos_del', 'Delete', '[608,1308][716,1409]'),
  node('key_pos_ime_action', 'Done', '[608,1409][716,1504]'),
].join('');

describe('gm-qa Android scripts', () => {
  it('taps keys where the keyboard shows them, whatever their case, and never another app', () => {
    const [letter, erase, enter] = placesOf(keyboardIn(screen), ['j', 'delete', 'enter']);
    expect([letter.x, letter.y]).toEqual([500, 1257]);
    expect([erase.x, erase.y]).toEqual([662, 1358]);
    expect(enter.name).toBe('Done');
  });

  it('refuses a key the keyboard does not show instead of tapping somewhere else', () => {
    expect(() => placesOf(keyboardIn(screen), ['7'])).toThrow('no key "7"');
  });

  it('tells the suggested words from the keys around them', () => {
    const words = keyboardIn(screen).filter((key: { suggestion: boolean }) => key.suggestion);
    expect(words.map((key: { name: string }) => key.name)).toEqual(['jhon', 'John']);
  });

  it('does not call a control working when the game moves as much by itself', () => {
    expect(judgeChange(0.04, 0.05)).toBe('inconclusive');
    expect(judgeChange(0, 0.002)).toBe('inconclusive');
    expect(judgeChange(0.01, 0.2)).toBe('pass');
  });

  it('never exits green on a failure, an unproved check or an empty run', () => {
    const run = (...results: string[]) => exitCode(results.map((result) => ({ result })));
    expect([run('pass', 'pass'), run('pass', 'inconclusive'), run('inconclusive', 'fail'), run()]).toEqual([
      0, 2, 1, 2,
    ]);
  });
});
