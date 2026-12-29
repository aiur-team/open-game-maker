import { screen, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { enterReportText } from '../../features/game-menu/bug-report.testing';
import { editorApi, fallbackAdmission, readyPlayFrame, renderGame } from './GameScreen.test.fixture';

afterEach(() => vi.unstubAllGlobals());

it.each([
  { who: 'somebody with edit access asks for the fix', canEdit: true, branches: ['main'] },
  { who: 'a maker without edit access only files the report', canEdit: false, branches: [] },
])('$who from the game menu', async ({ canEdit, branches }) => {
  const fetchSpy = vi.fn<typeof fetch>(async () => Response.json({ reportId: 'r1' }, { status: 201 }));
  vi.stubGlobal('fetch', fetchSpy);
  editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'other', canEdit });
  renderGame('/g/game?mode=play', undefined, { showBugComposer: true });
  await readyPlayFrame();
  fireEvent.click(screen.getByRole('button', { name: 'Global menu' }));
  const send = enterReportText('The door is stuck');
  await waitFor(() => expect(send).not.toHaveAttribute('aria-disabled', 'true'));
  fireEvent.click(send);
  await screen.findByRole('button', { name: 'Close' });
  expect(fetchSpy.mock.calls.filter(([url]) => url === '/api/v1/reports')).toHaveLength(1);
  expect(fallbackAdmission.admitJob.mock.calls.map(([request]) => request.branchId)).toEqual(branches);
});
