import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ReportCaptureRejected } from '../bug-report/send';
import { BUG_STILLS } from './bug-capture';
import { BugReportSheet } from './BugReportSheet';

type SpeechEvent = { kind: 'partial' | 'final'; text: string };
type DictationEvent = SpeechEvent | { code: string; message: string } | number;
const dictation = vi.hoisted(() => ({
  listeners: new Map<string, (value: DictationEvent) => void>(),
  start: vi.fn(),
  stop: vi.fn(),
  cancel: vi.fn(),
}));
vi.mock('@ogm/voice-client', () => ({
  Dictation: class {
    static isSupported() {
      return true;
    }

    pressStart = dictation.start;
    pressEnd = dictation.stop;
    cancel = dictation.cancel;

    on(event: string, listener: (value: DictationEvent) => void) {
      dictation.listeners.set(event, listener);
      return () => dictation.listeners.delete(event);
    }
  },
}));
vi.mock('../build-chat/conversation', () => ({ openConversation: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('Play bug report sheet', () => {
  // Kevin 12-18: "i expect bug reports to include 4 screenshots" (#3646), so nothing starts left out.
  it('sends all four screenshots unless the player leaves one out', async () => {
    const captures = BUG_STILLS.map(([, label]) => ({ label, image: `data:image/webp;base64,${label}` }));
    const fileBug = vi.fn().mockResolvedValue({});
    render(<BugReportSheet log="" fileBug={fileBug} onBack={vi.fn()} captureStills={async () => captures} />);
    expect(await screen.findByRole('button', { name: 'Screenshot 15 seconds ago', pressed: true })).toBeVisible();
    expect(screen.queryByText('Some recent screenshots could not be captured.')).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Describe the issue' }), { target: { value: 'Stuck' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByRole('button', { name: 'Close' });
    expect(fileBug.mock.calls[0]![3]).toEqual(captures);
  });

  it('shows report metadata and submits only selected screenshots', async () => {
    const captures = ['Now', '−5 s', '−10 s'].map((label) => ({ label, image: `data:image/webp;base64,${label}` }));
    const fileBug = vi.fn().mockResolvedValue({});
    render(
      <BugReportSheet
        log="game g1"
        fileBug={fileBug}
        onBack={vi.fn()}
        gameTitle="Goblin Cellar"
        version="v14"
        errorCount={2}
        privateIssue
        captureStills={vi.fn().mockResolvedValue(captures)}
      />,
    );

    expect(screen.getByRole('dialog', { name: 'Report a bug' })).toBeVisible();
    expect(screen.getByText('Goblin Cellar · v14')).toBeVisible();
    expect(screen.getByText('2 errors')).toBeVisible();
    expect(screen.getByText('Logs')).toBeVisible();
    expect(screen.getByText('Private issue')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Dictate' })).not.toBeInTheDocument();
    const current = await screen.findByRole('button', { name: 'Screenshot now', pressed: true });
    fireEvent.click(current);
    fireEvent.change(screen.getByRole('textbox', { name: 'Describe the issue' }), {
      target: { value: 'Frozen goblin' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(await screen.findByRole('button', { name: 'Close' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    expect(fileBug).toHaveBeenCalledWith('Frozen goblin', 'game g1', expect.any(String), captures.slice(1), undefined, {
      signal: expect.any(AbortSignal),
    });
  });

  it.each(['pending', 'ready'])('can send without screenshots if capture access ends while %s', async (stage) => {
    const fileBug = vi.fn().mockResolvedValue({});
    const captures = [{ label: 'Now', image: 'data:image/webp;base64,screenshot' }];
    let finishCapture!: (result: typeof captures) => void;
    const pending = new Promise<typeof captures>((resolve) => {
      finishCapture = resolve;
    });
    const props = { log: 'game g1', fileBug, onBack: vi.fn() };
    const sheet = render(<BugReportSheet {...props} captureStills={() => pending} />);
    if (stage === 'ready') {
      await act(async () => finishCapture(captures));
      screen.getByRole('button', { name: 'Screenshot now', pressed: true }).focus();
    } else {
      expect(screen.getByText('Preparing recent screenshots…')).toBeVisible();
    }

    sheet.rerender(<BugReportSheet {...props} />);
    await act(async () => finishCapture(captures));

    expect(screen.queryByRole('group', { name: 'Recent game screenshots' })).not.toBeInTheDocument();
    expect(screen.queryByText('Preparing recent screenshots…')).not.toBeInTheDocument();
    if (stage === 'ready') {
      expect(screen.getByRole('dialog')).toHaveFocus();
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      expect(props.onBack).toHaveBeenCalledOnce();
    }
    fireEvent.change(screen.getByRole('textbox', { name: 'Describe the issue' }), {
      target: { value: 'Frozen goblin' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(await screen.findByRole('button', { name: 'Close' })).toBeVisible();
    expect(fileBug).toHaveBeenCalledWith('Frozen goblin', 'game g1', expect.any(String), [], undefined, {
      signal: expect.any(AbortSignal),
    });
  });

  it('keeps the focused draft when dictation becomes available', () => {
    const props = { log: '', fileBug: vi.fn(), onBack: vi.fn() };
    const sheet = render(<BugReportSheet {...props} />);
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    const description = screen.getByRole('textbox', { name: 'Describe the issue' });
    act(() => description.focus());
    fireEvent.change(description, { target: { value: 'Frozen goblin' } });

    sheet.rerender(<BugReportSheet {...props} dictationOwner={{ gameId: 'g1', creatorId: 'member' }} />);

    expect(description).toBeVisible();
    expect(description).toHaveFocus();
    expect(description).toHaveValue('Frozen goblin');
    expect(screen.getByRole('button', { name: 'Dictate' })).toBeVisible();
  });

  it.each(['idle', 'listening', 'typing'])(
    'keeps the dialog focused when %s dictation becomes unavailable',
    (voiceState) => {
      const props = { log: '', fileBug: vi.fn(), onBack: vi.fn() };
      const sheet = render(<BugReportSheet {...props} dictationOwner={{ gameId: 'g1', creatorId: 'member' }} />);
      if (voiceState === 'typing') fireEvent.click(screen.getByRole('button', { name: 'Type instead' }));
      const dictate = screen.getByRole('button', { name: 'Dictate' });
      act(() => dictate.focus());
      if (voiceState === 'listening') fireEvent.click(dictate);

      sheet.rerender(<BugReportSheet {...props} />);

      expect(screen.getByRole('textbox', { name: 'Describe the issue' })).toBeVisible();
      const dialog = screen.getByRole('dialog');
      expect(dialog).toHaveFocus();
      fireEvent.keyDown(dialog, { key: 'Escape' });
      expect(props.onBack).toHaveBeenCalledOnce();
    },
  );

  it('stops authorized dictation and keeps the final text', () => {
    const { unmount } = render(
      <BugReportSheet
        log=""
        fileBug={vi.fn()}
        onBack={vi.fn()}
        dictationOwner={{ gameId: 'g1', creatorId: 'member' }}
      />,
    );
    expect(screen.queryByText('Private issue')).not.toBeInTheDocument();
    expect(dictation.start).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }));
    expect(dictation.start).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Stop talking' })).toBeVisible();
    act(() => dictation.listeners.get('transcript')?.({ kind: 'partial', text: 'Frozen' }));
    expect(screen.getByText('Frozen')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Stop talking' }));
    expect(dictation.stop).toHaveBeenCalledOnce();
    expect(screen.getByRole('status')).toHaveTextContent('Transcribing…');
    act(() => dictation.listeners.get('transcript')?.({ kind: 'final', text: 'Frozen goblin' }));
    expect(screen.getByRole('textbox', { name: 'Describe the issue' })).toHaveValue('Frozen goblin');
    expect(screen.getByRole('textbox', { name: 'Describe the issue' })).toHaveFocus();

    unmount();
    expect(dictation.cancel).toHaveBeenCalledOnce();
    expect(dictation.listeners.size).toBe(0);
  });

  it('switches to typing without waiting for a stalled final transcript', () => {
    render(
      <BugReportSheet
        log=""
        fileBug={vi.fn()}
        onBack={vi.fn()}
        dictationOwner={{ gameId: 'g1', creatorId: 'member' }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }));
    act(() => dictation.listeners.get('transcript')?.({ kind: 'partial', text: 'Frozen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop talking' }));
    fireEvent.click(screen.getByRole('button', { name: 'Type instead' }));

    expect(dictation.cancel).toHaveBeenCalledOnce();
    expect(screen.getByRole('textbox', { name: 'Describe the issue' })).toHaveValue('Frozen');
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
  });

  it('keeps the draft and keyboard focus when the microphone disconnects', () => {
    render(
      <BugReportSheet
        log=""
        fileBug={vi.fn()}
        onBack={vi.fn()}
        dictationOwner={{ gameId: 'g1', creatorId: 'member' }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Type instead' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Describe the issue' }), {
      target: { value: 'Frozen' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }));
    expect(screen.getByRole('button', { name: 'Stop talking' })).toHaveFocus();
    act(() => dictation.listeners.get('transcript')?.({ kind: 'partial', text: 'goblin' }));
    act(() => dictation.listeners.get('error')?.({ code: 'mic_lost', message: 'Microphone disconnected.' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Microphone disconnected.');
    expect(screen.getByRole('textbox', { name: 'Describe the issue' })).toHaveValue('Frozen goblin');
    expect(screen.getByRole('textbox', { name: 'Describe the issue' })).toHaveFocus();
  });

  it('returns to the typed draft when the microphone fails before transcribing', () => {
    render(
      <BugReportSheet
        log=""
        fileBug={vi.fn()}
        onBack={vi.fn()}
        dictationOwner={{ gameId: 'g1', creatorId: 'member' }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Type instead' }));
    const description = () => screen.getByRole('textbox', { name: 'Describe the issue' });
    fireEvent.change(description(), { target: { value: 'Frozen goblin' } });
    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }));
    act(() => dictation.listeners.get('error')?.({ code: 'mic_lost', message: 'Microphone disconnected.' }));

    expect(description()).toHaveValue('Frozen goblin');
    expect(description()).toHaveFocus();
  });

  it.each(['Cancel', 'Escape'])('does not send after %s dismisses the sheet during replay capture', async (dismiss) => {
    let finishReplay!: () => void;
    const replay = new Promise<undefined>((resolve) => {
      finishReplay = () => resolve(undefined);
    });
    const fileBug = vi.fn().mockResolvedValue({});
    const sheet = render(
      <BugReportSheet log="" fileBug={fileBug} captureReplay={() => replay} onBack={() => sheet.unmount()} />,
    );
    fireEvent.change(screen.getByRole('textbox', { name: 'Describe the issue' }), {
      target: { value: 'Frozen goblin' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(screen.getByRole('status')).toHaveTextContent('Sending…');
    expect(fileBug).not.toHaveBeenCalled();

    if (dismiss === 'Cancel') fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    else fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await act(async () => finishReplay());

    expect(fileBug).not.toHaveBeenCalled();
  });

  it('keeps Escape working while the report is sending and focuses Retry on rejection', async () => {
    let rejectReport: (error: Error) => void = () => {};
    const fileBug = vi.fn(
      () =>
        new Promise<object>((_resolve, reject) => {
          rejectReport = reject;
        }),
    );
    const onBack = vi.fn();
    render(<BugReportSheet log="" fileBug={fileBug} onBack={onBack} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Describe the issue' }), {
      target: { value: 'Frozen goblin' },
    });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));
    const dialog = screen.getByRole('dialog');
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(dialog).toHaveFocus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(cancel).toHaveFocus();
    fireEvent.keyDown(cancel, { key: 'Tab' });
    expect(cancel).toHaveFocus();
    fireEvent.keyDown(cancel, { key: 'Escape' });
    expect(onBack).toHaveBeenCalledOnce();
    await act(async () => rejectReport(new Error('offline')));
    expect(screen.getByRole('button', { name: 'Retry' })).toHaveFocus();
  });

  it('can exclude screenshots before retrying the same report', async () => {
    const screenshot = { label: 'Now', image: 'data:image/webp;base64,screenshot' };
    const fileBug = vi.fn().mockRejectedValueOnce(new ReportCaptureRejected()).mockResolvedValue({});
    render(
      <BugReportSheet log="game g1" fileBug={fileBug} onBack={vi.fn()} captureStills={async () => [screenshot]} />,
    );
    const capture = await screen.findByRole('button', { name: 'Screenshot now', pressed: true });
    fireEvent.change(screen.getByRole('textbox', { name: 'Describe the issue' }), {
      target: { value: 'Frozen goblin' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(capture).toBeEnabled();
    fireEvent.click(capture);
    expect(capture).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(retry);

    expect(await screen.findByRole('button', { name: 'Close' })).toBeVisible();
    const attempt = fileBug.mock.calls[0]?.[2];
    expect(attempt).toEqual(expect.any(String));
    expect(fileBug.mock.calls.map((args) => args.slice(0, 4))).toEqual([
      ['Frozen goblin', 'game g1', attempt, [screenshot]],
      ['Frozen goblin', 'game g1', attempt, []],
    ]);
  });

  it('retries an uncertain delivery with its original screenshot selection and request key', async () => {
    const screenshot = { label: 'Now', image: 'data:image/webp;base64,screenshot' };
    const fileBug = vi.fn().mockRejectedValueOnce(new TypeError('Connection lost')).mockResolvedValue({});
    const captureStills = async () => [screenshot];
    render(<BugReportSheet log="" fileBug={fileBug} onBack={vi.fn()} captureStills={captureStills} />);
    const capture = await screen.findByRole('button', { name: 'Screenshot now', pressed: true });
    fireEvent.change(screen.getByRole('textbox', { name: 'Describe the issue' }), {
      target: { value: 'Frozen goblin' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(capture).toBeDisabled();
    fireEvent.click(retry);

    expect(await screen.findByRole('button', { name: 'Close' })).toBeVisible();
    expect(fileBug.mock.calls[1]?.slice(0, 4)).toEqual(fileBug.mock.calls[0]?.slice(0, 4));
  });

  it('shows the original retry screenshots when capture access returns', async () => {
    const captures = [
      { label: 'Now', image: 'data:image/webp;base64,oldNow' },
      { label: '−5 s', image: 'data:image/webp;base64,oldEarlier' },
    ];
    const fileBug = vi.fn().mockRejectedValueOnce(new TypeError('Connection lost')).mockResolvedValue({});
    const props = { log: '', fileBug, onBack: vi.fn() };
    const sheet = render(<BugReportSheet {...props} captureStills={async () => captures} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Screenshot now', pressed: true }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Describe the issue' }), {
      target: { value: 'Frozen goblin' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    const retry = await screen.findByRole('button', { name: 'Retry' });

    sheet.rerender(<BugReportSheet {...props} />);
    expect(screen.queryByRole('group', { name: 'Recent game screenshots' })).not.toBeInTheDocument();
    expect(retry).toHaveAttribute('aria-disabled', 'true');
    expect(retry).toHaveFocus();
    fireEvent.click(retry);
    expect(fileBug).toHaveBeenCalledOnce();

    const newCaptures = captures.map(({ label }) => ({ label, image: 'data:image/webp;base64,new' }));
    sheet.rerender(<BugReportSheet {...props} captureStills={async () => newCaptures} />);
    await screen.findByRole('button', { name: 'Screenshot 5 seconds ago', pressed: true });
    expect(screen.getByRole('img', { name: 'Game screenshot −5 s' })).toHaveAttribute('src', captures[1]!.image);
    expect(screen.queryByRole('button', { name: 'Screenshot now', pressed: true })).not.toBeInTheDocument();

    fireEvent.click(retry);
    expect(await screen.findByRole('button', { name: 'Close' })).toBeVisible();
    expect(fileBug.mock.calls[1]?.[3]).toEqual(captures.slice(1));
  });
});
