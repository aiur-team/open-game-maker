import { expect, it } from 'vitest';

import { ApiError } from '../../../lib/api/client';
import { forkErrorText, forkRefusalText } from './fork-refusal';

const terms = 'Please share no changed copies.';
const forbidden = `The author of this game doesn’t allow copies of it, so it can’t be forked. Their terms: ${terms}`;

it('says why a game made by someone else cannot be forked, with the terms its author set (#4714)', () => {
  expect(forkRefusalText('terms_not_recorded')).toBe(
    'This game was made by someone else, and its author’s terms aren’t recorded here yet, so it can’t be forked.',
  );
  expect(forkRefusalText('terms_forbid_copy', terms)).toBe(forbidden);
  expect(forkErrorText(new ApiError(403, { error: 'terms_forbid_copy', terms }))).toBe(forbidden);
});
