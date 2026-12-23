import { expect, it } from 'vitest';

import { gameToHostSchema, hostToGameSchema, REPORT_STILL_OFFSETS_MS } from '../src/bridge.js';
import { CreateReport, CreateReportResponse } from '../src/reports.js';
import { loadJson } from './helpers.js';

const captures = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ label: `still ${index}`, image: 'data:image/webp;base64,YWJj' }));

// A report keeps four moments: now, −5 s, −10 s and −15 s (#3646).
it('asks a game for the four moments of a report and no others', () => {
  const request = (offsetMs: number) => ({ v: 1, id: 'still', t: 'capture.still', payload: { offsetMs } });
  expect(REPORT_STILL_OFFSETS_MS).toEqual([0, 5_000, 10_000, 15_000]);
  for (const offset of REPORT_STILL_OFFSETS_MS) expect(hostToGameSchema.safeParse(request(offset)).success).toBe(true);
  for (const offset of [2_500, 20_000]) expect(hostToGameSchema.safeParse(request(offset)).success).toBe(false);
});

it('stores up to four stills with a report', () => {
  const report = { gameId: 'g_70000000-0000-4000-8000-000000000001', buildHash: 'build' };
  expect(CreateReport.safeParse({ ...report, captures: captures(4) }).success).toBe(true);
  expect(CreateReport.safeParse({ ...report, captures: captures(5) }).success).toBe(false);
  const stored = {
    reportId: 'r_70000000-0000-4000-8000-000000000001',
    signature: 'a'.repeat(64),
    route: 'stored',
    capturesStored: 4,
  };
  expect(CreateReportResponse.safeParse(stored).success).toBe(true);
});

it('accepts how far back a build can answer', () => {
  const ready = loadJson('fixtures/live-builds/bridge/protocol-1/ready.json') as { payload: object };
  const advertise = (reportStillMaxMs: unknown) =>
    gameToHostSchema.safeParse({ ...ready, payload: { ...ready.payload, reportStillMaxMs } });
  expect(advertise(15_000).data).toMatchObject({ payload: { reportStillMaxMs: 15_000 } });
  expect(advertise('all').success).toBe(false);
});
