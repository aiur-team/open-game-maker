import { describe, expect, it } from 'vitest';
import { reportDescription, reportDevice } from '../src/reports/report-display.js';

describe('report display', () => {
  it('keeps ordinary multi-paragraph descriptions intact', () => {
    const text = 'First paragraph\n\ntime after the door opens\n\nLast paragraph';
    expect(reportDescription(text)).toEqual({ text, diagnostics: [] });
  });

  it('identifies browsers without mistaking Chrome on iOS for Safari', () => {
    expect(reportDevice('Mozilla/5.0 (iPhone) CriOS/123 Mobile/15E148 Safari/604.1')).toBe('iPhone, Chrome');
    expect(reportDevice('Mozilla/5.0 (iPad) Version/18.0 Safari/605.1')).toBe('iPad, Safari');
    expect(reportDevice('unknown')).toBeUndefined();
  });

  it.each(['', '&scenario=combat%2Fgoblin-cave', '&scenario=combat%2Fgoblin-cave&seed=42'])(
    'separates a snapshot with suffix %s in a full report',
    (suffix) => {
      const snapshot = `https://example.test/g/cellar?build=build_1&snapshot=snap_1${suffix}`;
      expect(reportDescription(`Long description\n\nSnapshot: ${snapshot}`)).toEqual({
        text: 'Long description',
        diagnostics: [{ key: 'Snapshot', value: snapshot }],
      });
    },
  );

  it('recognizes live-play diagnostics and a clipped legacy header', () => {
    const live = reportDescription('Door stuck\n\ngame g1\nbuild live-12\nmode play\nbridge ready');
    expect(live.text).toBe('Door stuck');
    expect(live.diagnostics).toContainEqual({ key: 'mode', value: 'play' });
    const header = '\n\ntime 2026-12-14T12:00:00.000Z\ngame g1\nbuild build_123\nmode p';
    const text = 'x'.repeat(2000 - header.length);
    expect(reportDescription(text + header).text).toBe(text);
  });
});
