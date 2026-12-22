import type { QaCache } from '@ogm/gm-verify';

import type { QaTransfer } from './qa-transfer.js';

export type ReviewE2eConfig = {
  /** The app the creator opens, e.g. the deployed origin. */
  origin: string;
  /** The API the host reaches directly for the internal QA routes. */
  api: string;
  internalToken: string;
  cookie: { name: string; value: string };
  out: string;
  /** Test-only: hides the round's note box, the regression the run must catch. */
  injectRegression: boolean;
  /** Test-only: the review picture's URL answers 404, a broken media URL the run must catch. */
  breakMedia: boolean;
  /** One id per run, so a viewport's fixtures never meet another's. */
  stamp: string;
  /** Run creator-accessible checks only; owner verdicts are checked separately. */
  creatorOnly?: boolean;
  /** The lease must still own the isolated daemon when every fixture is seeded. */
  daemonLease?: string;
  /** Keep this account's HTTP cache between contexts and runs. */
  cache?: QaCache;
};

export type ViewportOutcome = { viewport: string; ok: boolean; failure?: string; stills: string[]; url?: string };
export type ViewportResult = ViewportOutcome & { transfer: QaTransfer };
