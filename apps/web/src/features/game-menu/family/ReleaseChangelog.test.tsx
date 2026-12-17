import type { Release } from '@ogm/contracts/browser';
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { ReleaseChangelog } from './ReleaseChangelog';

it('links safe ticket URLs while treating unsafe URLs as plain text', () => {
  const release = {
    id: 'r1',
    version: '1.2.0',
    changelog: {
      summary: 'Changes',
      items: [
        { kind: 'add', text: 'Added a forest', url: 'https://github.com/example/game/pull/12' },
        { kind: 'fix', text: 'Fixed the gate', url: 'javascript:alert(1)' },
      ],
    },
  } as Release;
  render(<ReleaseChangelog releases={[release]} />);
  expect(screen.getByRole('link', { name: 'Added a forest' })).toHaveAttribute(
    'href',
    'https://github.com/example/game/pull/12',
  );
  expect(screen.getByText('Fixed the gate').closest('a')).toBeNull();
});
