import type { ExportMode, RightsBlocker } from '../src/assets-export/plan.js';

const UNCONFIRMED = { personal: 'unconfirmed-license', shareable: 'unconfirmed-license' } as const;

export const EXPECTED_BLOCKERS: Record<string, Record<ExportMode, RightsBlocker['code'] | null>> = {
  'CC-BY-4.0': { personal: null, shareable: null },
  'CC-BY-ND-4.0': { personal: null, shareable: null },
  'CC-BY-SA-4.0': { personal: null, shareable: null },
  'CC0-1.0': { personal: null, shareable: null },
  'LicenseRef-ansimuz-free': { personal: null, shareable: null },
  'LicenseRef-bdragon-free-noncommercial': UNCONFIRMED,
  'LicenseRef-caseportman-royalty-free': UNCONFIRMED,
  'LicenseRef-clockworkraven': UNCONFIRMED,
  'LicenseRef-hattap-commercial': { personal: 'not-personal-ok', shareable: 'private-audience' },
  'LicenseRef-itch-custom': UNCONFIRMED,
  'LicenseRef-kevin-owned': { personal: 'not-personal-ok', shareable: 'private-audience' },
  'LicenseRef-leohpaz-minifantasy': UNCONFIRMED,
  'LicenseRef-limezu-commercial': { personal: 'not-personal-ok', shareable: 'private-audience' },
  'LicenseRef-limezu-standard': { personal: 'not-personal-ok', shareable: 'private-audience' },
  'LicenseRef-pixelfrog-enemy': { personal: 'no-redistribution', shareable: 'no-redistribution' },
  'LicenseRef-pixelfrog-free': { personal: null, shareable: null },
  'LicenseRef-pixelfrog-warfare': { personal: 'no-redistribution', shareable: 'no-redistribution' },
  'LicenseRef-Pixabay-Content-License': UNCONFIRMED,
  'LicenseRef-Quaternius-QAL-1.0': UNCONFIRMED,
  'LicenseRef-royalty-free-no-resale': UNCONFIRMED,
  'LicenseRef-smallscaleint-itch': { personal: 'not-personal-ok', shareable: 'private-audience' },
  'LicenseRef-sidetrax-royalty-free': { personal: 'not-personal-ok', shareable: 'private-audience' },
  'LicenseRef-Sonniss-GDC': UNCONFIRMED,
  'LicenseRef-synty-personal': { personal: 'not-personal-ok', shareable: 'private-audience' },
  'LicenseRef-untiedgames': UNCONFIRMED,
  MIT: { personal: null, shareable: null },
  NOASSERTION: { personal: 'noassertion', shareable: 'noassertion' },
  'OFL-1.1': { personal: null, shareable: null },
};
