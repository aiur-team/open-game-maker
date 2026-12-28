import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ReportCaptureRejected } from '../bug-report/send';
import type { UnsentSlot } from './bug-capture';
import { BugReportSheet } from './BugReportSheet';

vi.mock('../build-chat/conversation', () => ({ openConversation: vi.fn() }));

afterEach(cleanup);

const slot = (scope = 'player'): UnsentSlot => ({ scope, current: undefined });
const still = (image: string) => ({ label: 'Now', image: `data:image/webp;base64,${image}` });

function describeAndSend(text: string) {
  fireEvent.change(screen.getByRole('textbox', { name: 'Describe the issue' }), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
}

describe('a bug report the player closes before it is confirmed', () => {
  it('tells the player that the report was sent', async () => {
    render(<BugReportSheet log="" fileBug={vi.fn().mockResolvedValue({})} onBack={vi.fn()} />);
    describeAndSend('Frozen goblin');
    expect(await screen.findByText('Report sent. Thank you!')).toBeVisible();
  });

  it('comes back after closing and retries as the same report, so it is never filed twice', async () => {
    const unsent = slot();
    const fileBug = vi.fn().mockRejectedValueOnce(new TypeError('Connection lost')).mockResolvedValue({});
    const props = { fileBug, unsent, onBack: vi.fn() };
    const first = render(<BugReportSheet {...props} log="first log" captureStills={async () => [still('before')]} />);
    await screen.findByRole('button', { name: 'Screenshot now', pressed: true });
    describeAndSend('Frozen goblin');
    await screen.findByRole('button', { name: 'Retry' });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    first.unmount();

    const second = render(<BugReportSheet {...props} log="later log" captureStills={async () => [still('after')]} />);
    expect(screen.getByText('Frozen goblin')).toBeVisible();
    expect(screen.getByRole('img', { name: 'Game screenshot Now' })).toHaveAttribute('src', still('before').image);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('Report sent. Thank you!')).toBeVisible();
    expect(fileBug.mock.calls[0]?.slice(0, 2)).toEqual(['Frozen goblin', 'first log']);
    expect(fileBug.mock.calls[1]?.slice(0, 4)).toEqual(fileBug.mock.calls[0]?.slice(0, 4));

    second.unmount();
    render(<BugReportSheet {...props} log="" />);
    expect(screen.getByRole('textbox', { name: 'Describe the issue' })).toHaveValue('');
  });

  it('keeps a report closed while sending, until the first request turns out to be stored', async () => {
    const unsent = slot();
    let stored: (result: object) => void = () => {};
    const fileBug = vi.fn(() => new Promise<object>((resolve) => (stored = resolve)));
    const props = { log: '', fileBug, unsent, onBack: vi.fn() };
    const first = render(<BugReportSheet {...props} />);
    describeAndSend('Frozen goblin');
    await waitFor(() => expect(fileBug).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    first.unmount();

    const second = render(<BugReportSheet {...props} />);
    expect(screen.getByText('Frozen goblin')).toBeVisible();
    expect(screen.getByText('Delivery unconfirmed')).toBeVisible();
    second.unmount();

    await act(async () => stored({}));
    render(<BugReportSheet {...props} />);
    expect(screen.queryByText('Frozen goblin')).not.toBeInTheDocument();
  });
});

describe('a kept bug report', () => {
  it('can be sent again without the pictures after the API refused them', async () => {
    const fileBug = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Connection lost'))
      .mockRejectedValueOnce(new ReportCaptureRejected())
      .mockResolvedValue({});
    render(
      <BugReportSheet
        log=""
        fileBug={fileBug}
        unsent={slot()}
        onBack={vi.fn()}
        captureStills={async () => [still('big')]}
      />,
    );
    await screen.findByRole('button', { name: 'Screenshot now', pressed: true });
    describeAndSend('Frozen goblin');
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Not sent')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Screenshot now', pressed: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Report sent. Thank you!')).toBeVisible();
    expect(fileBug.mock.calls[2]?.[3]).toEqual([]);
  });

  it('never shows it to another account that signs in while the sheet is open', async () => {
    const props = { log: '', fileBug: vi.fn().mockRejectedValue(new TypeError('offline')), onBack: vi.fn() };
    const sheet = render(<BugReportSheet {...props} unsent={slot('first account')} />);
    describeAndSend('Frozen goblin');
    await screen.findByRole('button', { name: 'Retry' });

    sheet.rerender(<BugReportSheet {...props} unsent={slot('second account')} />);
    expect(screen.queryByText('Frozen goblin')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Describe the issue' })).toHaveValue('');
  });

  it('lets the player discard it and start a new report', async () => {
    const unsent = slot();
    const props = { log: '', fileBug: vi.fn().mockRejectedValue(new TypeError('offline')), unsent, onBack: vi.fn() };
    const sheet = render(<BugReportSheet {...props} />);
    describeAndSend('Frozen goblin');
    fireEvent.click(await screen.findByRole('button', { name: 'Discard' }));
    expect(props.onBack).toHaveBeenCalledOnce();
    sheet.unmount();

    render(<BugReportSheet {...props} />);
    expect(screen.getByRole('textbox', { name: 'Describe the issue' })).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });
});
