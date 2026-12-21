import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { DesignSourceRow } from './DesignSourceRow';

vi.mock('../../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'u1' } } }) }));
vi.mock('../../../routes/games/useGames', () => ({
  useGames: () => ({
    data: [
      { id: 'dusk', title: 'Dusk Helm' },
      { id: 'goblin', title: 'Goblin Cellar' },
    ],
  }),
}));

afterEach(cleanup);

const game = { id: 'goblin', title: 'Goblin Cellar' };
const options = () => screen.getAllByRole('option').map((option) => option.textContent);

/* Kevin 2026-12-21: the saved layout is named after the game; other games read "Copy <game>". */
it('names the layout after this game and offers each other game as a copy', () => {
  const onChange = vi.fn();
  render(<DesignSourceRow game={game} saved={false} onChange={onChange} />);
  expect(screen.getByLabelText('Edit')).toHaveDisplayValue('Goblin Cellar');
  expect(options()).toEqual(['Goblin Cellar', 'Custom', 'Copy Dusk Helm']);
  fireEvent.change(screen.getByLabelText('Edit'), { target: { value: 'copy:dusk' } });
  expect(onChange).toHaveBeenLastCalledWith('dusk');
  fireEvent.change(screen.getByLabelText('Edit'), { target: { value: 'custom' } });
  expect(onChange).toHaveBeenLastCalledWith('custom');
  expect(screen.getByLabelText('Edit')).toHaveDisplayValue('Goblin Cellar');
});

it("offers this game's own controls back once a layout is saved", () => {
  const onChange = vi.fn();
  render(<DesignSourceRow game={game} saved onChange={onChange} />);
  expect(options()).toEqual(['Goblin Cellar', 'Custom', 'Copy Dusk Helm', 'Copy Goblin Cellar']);
  fireEvent.change(screen.getByLabelText('Edit'), { target: { value: 'copy:goblin' } });
  expect(onChange).toHaveBeenLastCalledWith('goblin');
});
