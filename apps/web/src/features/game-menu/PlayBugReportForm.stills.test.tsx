import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { BUG_STILLS } from './bug-capture';
import { BugReportSheet } from './BugReportSheet';

vi.mock('../build-chat/conversation', () => ({ openConversation: vi.fn() }));
afterEach(cleanup);

// Kevin 12-18: "i expect bug reports to include 4 screenshots" (#3646), so nothing starts left out.
it.each([
  ['four', 4],
  ['three from an older build', 3],
])('sends %s screenshots unless the player leaves one out', async (_name, count) => {
  const captures = BUG_STILLS.slice(0, count).map(([, label]) => ({ label, image: `data:image/webp;base64,${label}` }));
  const fileBug = vi.fn().mockResolvedValue({});
  const captureStills = async () => captures;
  render(<BugReportSheet log="" fileBug={fileBug} onBack={vi.fn()} captureStills={captureStills} />);
  expect(await screen.findAllByRole('button', { name: /^Screenshot /, pressed: true })).toHaveLength(count);
  expect(screen.queryByText('Some recent screenshots could not be captured.')).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox', { name: 'Describe the issue' }), { target: { value: 'Stuck' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await screen.findByRole('button', { name: 'Close' });
  expect(fileBug.mock.calls[0]![3]).toEqual(captures);
});
