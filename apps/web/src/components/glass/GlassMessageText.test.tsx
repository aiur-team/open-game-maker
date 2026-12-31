import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';

import { GlassChatMessage } from './GlassChrome';

const bubble = (text: string) => {
  const { container } = render(<GlassChatMessage tone="agent" text={text} />);
  expect(container.children).toHaveLength(1);
  return container.querySelector<HTMLElement>('.ogm-glass-message > .ogm-message-text')!;
};
const html = (text: string) => bubble(text).innerHTML;

it('formats a whole report inside one bubble', () => {
  const view = bubble(
    [
      '## Swamp *update*',
      '**Done.** The ~~old~~ gate uses `load_game_state`.',
      'Second line',
      '',
      '1. First',
      '2. Second',
      '   - nested **item**',
      '',
      '> Quoted words',
      '',
      '```ts',
      'const a = "**raw**";',
      '',
      '# not a heading',
      '```',
      '| Enemy | Speed |',
      '|---|:-:|',
      '| Frog \\| Toad | `4` |',
      '',
      '- [x] built',
      '- [ ] tested',
      '',
      '---',
      'See [the build](https://example.org/a_(b)) or https://example.org/c_d_e.',
    ].join('\n'),
  );
  expect(within(view).getByRole('heading').innerHTML).toBe('Swamp <em>update</em>');
  expect(view.querySelector('p')!.innerHTML).toBe(
    '<strong>Done.</strong> The <del>old</del> gate uses <code>load_game_state</code>.\nSecond line',
  );
  expect(view.querySelector('ol > li:nth-child(2) > ul > li strong')).toHaveTextContent('item');
  expect(view.querySelector('blockquote')).toHaveTextContent('Quoted words');
  expect(view.querySelector('pre')!.textContent).toBe('const a = "**raw**";\n\n# not a heading');
  expect(screen.getAllByRole('cell').map(({ textContent }) => textContent)).toEqual(['Frog | Toad', '4']);
  expect(screen.getByRole('region', { name: 'Table' })).toContainElement(screen.getByRole('table'));
  expect(view).toHaveTextContent('☑ built');
  expect(view.querySelector('hr')).not.toBeNull();
  expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
    'https://example.org/a_(b)',
    'https://example.org/c_d_e',
  ]);
});

it('leaves ordinary words, names and globs alone', () => {
  for (const text of ['One\nTwo', 'load_game_state 2 * 3 * 4', 'src/**/a.ts and lib/**/b.ts', '-5 damage\n2026. ok'])
    expect(html(text)).toBe(`<p>${text}</p>`);
});

it('never makes HTML, unsafe links or pictures from other hosts out of message text', () => {
  const view = bubble(
    '<img src=x onerror=alert(1)><script>alert(1)</script>\n\n[a](javascript:alert(1)) [b](data:text/html,x) ' +
      '[c](/api/v1/me) [**d**](JaVaScRiPt:alert) ![spy](https://evil.example/p.png?q=1) ![x](javascript:alert)',
  );
  expect(view.querySelector('img, script')).toBeNull();
  expect(view).toHaveTextContent('<img src=x onerror=alert(1)><script>alert(1)</script>');
  const links = screen.getAllByRole('link');
  expect(links).toHaveLength(1);
  expect(links[0]).toHaveTextContent('spy');
  expect(links[0]).toHaveAttribute('rel', 'noopener noreferrer');
});

it('shows a picture from OGM or GitHub, and its link when it cannot load', () => {
  const blob = `/blobs/sha256/${'a'.repeat(64)}`;
  const address = 'https://github.com/user-attachments/assets/1';
  bubble(`![Gate](${blob}) ![Frog](${address})`);
  expect(screen.getByRole('img', { name: 'Gate' })).toHaveAttribute('src', blob);
  fireEvent.error(screen.getByRole('img', { name: 'Frog' }));
  expect(screen.getByRole('link', { name: 'Frog' })).toHaveAttribute('href', address);
});

it('formats a message still being written as it will read once its marks close', () => {
  expect(html('The **new ga')).toBe('<p>The <strong>new ga</strong></p>');
  expect(html('The **new gate*')).toBe('<p>The <strong>new gate</strong></p>');
  expect(html('Run `pnpm te')).toBe('<p>Run <code>pnpm te</code></p>');
  expect(html('See [the build](https://exa')).toBe('<p>See the build</p>');
  expect(bubble('```ts\nconst a = `x').querySelector('pre')!.textContent).toBe('const a = `x');
  for (const text of ['| A | B |', '| A | B |\n|--', '| A | B |\n|---|---|'])
    expect(bubble(text).querySelectorAll('th')).toHaveLength(2);
});

it('shows only the code when a message ends with a code block', () => {
  expect(bubble('Run this:\n```sh\npnpm test\n```').querySelector('pre')!.textContent).toBe('pnpm test');
});

it('stays quick on hostile text', () => {
  const start = performance.now();
  for (const text of ['[', '**a ', '`', '> ', '![a](', '*_', '- ', '|', 'a  ']) html(text.repeat(20_000));
  expect(performance.now() - start).toBeLessThan(5_000);
});

it("puts the voice mark above a spoken message's words, and none on a typed one", () => {
  const { container, rerender } = render(<GlassChatMessage tone="self" text="A tiny bakery" spoken />);
  const mark = container.querySelector('.ogm-message-wave')!;
  expect(mark).toHaveAttribute('aria-hidden', 'true');
  expect(mark.children).toHaveLength(6);
  expect(mark.nextElementSibling).toHaveTextContent('A tiny bakery');
  rerender(<GlassChatMessage tone="self" text="A tiny bakery" />);
  expect(container.querySelector('.ogm-message-wave')).toBeNull();
});
