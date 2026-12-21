import type { Audience, Processing, Redistribution, Use } from '@ogm/contracts';

export type LicenseRow = {
  /** The card's `license`: an SPDX id, `NOASSERTION` or a `LicenseRef-*` id. */
  id: string;
  /** Values found in `pack.json` and the catalog that mean this row (originals are never rewritten). */
  aliases: string[];
  ceiling: {
    uses: Use[];
    audience: Audience;
    redistribution: Redistribution;
    attribution: string | null;
    forbids?: Use[];
  };
  /** `local-only` for every `LicenseRef-*` row, `NOASSERTION` and the unconfirmed CC rows (never wider than intake). */
  processing: Processing;
  /** Where the terms were read: a file name or a vendor page, never a link with a key or serial. */
  ref: string;
  note: string;
  /** Pack-specific caveats when several sources share one SPDX row. */
  pack_notes?: Record<string, string>;
  /** SHA-256 of a known vendor licence after lower-casing and collapsing whitespace. */
  license_text_sha256?: string;
  /** Omitted = unconfirmed: the strict default basis applies (C3 §5). */
  confirmed?: { by: 'kevin'; on: string };
  /** Kevin's explicit confirmation that this licence allows copies on his own devices. */
  personal_devices?: { by: 'kevin'; on: string; quote: string };
};

const ALL_USES: Use[] = ['in-game', 'placeholder', 'derive-layout', 'style-reference', 'vision-input'];
const PIXEL_USES: Use[] = ['in-game', 'placeholder', 'style-reference', 'vision-input'];

/** Sorted by id; `pnpm --filter @ogm/asset-cards licenses:emit` writes it to `data/licenses.json`. */
export const LICENSES: LicenseRow[] = [
  {
    id: 'CC-BY-4.0',
    aliases: [],
    ceiling: {
      uses: ALL_USES,
      audience: 'public',
      redistribution: 'free',
      attribution: "Credit the creator the pack's licence file names, link CC BY 4.0 and say if the asset was changed",
    },
    processing: 'local-only',
    ref: 'https://creativecommons.org/licenses/by/4.0/legalcode',
    note: 'CC BY 4.0: use, adapt and redistribute, commercial use included, with credit. Unconfirmed: a rebuild keeps a card only when its confirmed rights equal this ceiling.',
  },
  {
    id: 'CC-BY-ND-4.0',
    aliases: [],
    ceiling: {
      uses: ['in-game', 'placeholder', 'vision-input'],
      audience: 'public',
      redistribution: 'free',
      attribution: "Credit the creator the pack's licence file names and link CC BY-ND 4.0",
    },
    processing: 'local-only',
    ref: 'https://creativecommons.org/licenses/by-nd/4.0/legalcode',
    note: 'CC BY-ND 4.0: use and share unchanged copies with credit; no derivatives, so no recolour, edit, derive-layout or style-reference. Unconfirmed.',
  },
  {
    id: 'CC-BY-SA-4.0',
    aliases: [],
    ceiling: {
      uses: ALL_USES,
      audience: 'public',
      redistribution: 'free',
      attribution:
        "Credit the creator the pack's licence file names, link CC BY-SA 4.0, say if changed and share changes under CC BY-SA 4.0",
    },
    processing: 'local-only',
    ref: 'https://creativecommons.org/licenses/by-sa/4.0/legalcode',
    note: 'CC BY-SA 4.0: use, adapt and redistribute with credit; adapted assets must be shared under CC BY-SA 4.0. Unconfirmed.',
  },
  {
    id: 'CC0-1.0',
    aliases: ['angais-pixel-art-atlas', 'kaykit', 'kenney'],
    ceiling: { uses: ALL_USES, audience: 'public', redistribution: 'free', attribution: null },
    processing: 'any',
    ref: 'License.txt',
    note: 'CC0 public domain dedication; credit optional.',
    pack_notes: {
      'angais-pixel-art-atlas':
        "CC0 only to the extent of Angais's rights; it does not grant third-party or trademark rights or override the Krea 2 Community License, its commercial-use provisions, or the Krea Acceptable Use Policy.",
    },
    // Kenney Tiny Dungeon 1.0 License.txt, lower-cased with whitespace collapsed.
    license_text_sha256: '0c0f722d36d8d887fe238dd6c25ac42a6711b0d87db7835cc8d90a497271f9fe',
    confirmed: { by: 'kevin', on: '2026-10-26' },
  },
  {
    id: 'LicenseRef-ansimuz-free',
    aliases: ['ansimuz-free-commercial'],
    ceiling: { uses: PIXEL_USES, audience: 'public', redistribution: 'in-build', attribution: 'ansimuz' },
    processing: 'local-only',
    ref: 'ansimuz itch.io store page, copied to License.txt',
    note: 'Free for commercial projects with credit to ansimuz; raw files never redistributed; local processing only.',
    confirmed: { by: 'kevin', on: '2026-10-30' },
  },
  {
    id: 'LicenseRef-bdragon-free-noncommercial',
    aliases: [],
    ceiling: { uses: ALL_USES, audience: 'private', redistribution: 'none', attribution: null },
    processing: 'local-only',
    ref: 'License.txt',
    note: 'Free tier for non-commercial games. Approved for private use in invite-only games, with no redistribution.',
  },
  {
    id: 'LicenseRef-caseportman-royalty-free',
    aliases: ['caseportman-royalty-free'],
    ceiling: { uses: PIXEL_USES, audience: 'public', redistribution: 'in-build', attribution: null },
    processing: 'local-only',
    ref: 'license.txt',
    note: 'Project use and edits permitted; standalone resale and redistribution prohibited. Awaiting Kevin confirmation.',
  },
  {
    id: 'LicenseRef-clockworkraven',
    aliases: [],
    ceiling: { uses: ALL_USES, audience: 'public', redistribution: 'in-build', attribution: null },
    processing: 'local-only',
    ref: 'License.txt',
    note: 'Raven Fantasy Icons free tier. Project use is approved and standalone sale or distribution is prohibited.',
  },
  {
    id: 'LicenseRef-hattap-commercial',
    aliases: ['custom-commercial-ok'],
    ceiling: { uses: PIXEL_USES, audience: 'private', redistribution: 'in-build', attribution: null },
    processing: 'local-only',
    ref: 'Hat Tap Games itch.io store page, copied to License.txt',
    note: 'Use in commercial projects; credit appreciated, not required; raw files never redistributed; local processing only.',
    confirmed: { by: 'kevin', on: '2026-10-30' },
  },
  {
    id: 'LicenseRef-itch-custom',
    aliases: [],
    ceiling: {
      uses: ['in-game', 'placeholder', 'vision-input'],
      audience: 'private',
      redistribution: 'in-build',
      attribution: null,
    },
    processing: 'local-only',
    ref: 'itch.io store page, copied to License.txt',
    note: 'An itch.io purchase whose terms have not been read yet; the strict default applies until Kevin confirms a row.',
  },
  {
    id: 'LicenseRef-kevin-owned',
    aliases: ['unknown-owned'],
    ceiling: { uses: ALL_USES, audience: 'private', redistribution: 'in-build', attribution: null },
    processing: 'local-only',
    ref: 'Kevin owner confirmation',
    note: 'Owner-confirmed pack; private use, in-build redistribution only, and local-only processing.',
    confirmed: { by: 'kevin', on: '2026-11-20' },
  },
  {
    id: 'LicenseRef-leohpaz-minifantasy',
    aliases: [],
    ceiling: { uses: ALL_USES, audience: 'public', redistribution: 'in-build', attribution: null },
    processing: 'local-only',
    ref: 'License.txt',
    note: 'Minifantasy Dungeon Audio. Project use is approved, credit is appreciated, and the pack may not be redistributed.',
  },
  {
    id: 'LicenseRef-limezu-commercial',
    aliases: ['LimeZu-commercial'],
    ceiling: { uses: PIXEL_USES, audience: 'private', redistribution: 'in-build', attribution: 'LimeZu' },
    processing: 'local-only',
    ref: 'LimeZu itch.io store page, copied to License.txt',
    note: 'LimeZu licence: commercial or non-commercial use, edits allowed, credit LimeZu, no resale or redistribution.',
    confirmed: { by: 'kevin', on: '2026-10-30' },
  },
  {
    id: 'LicenseRef-limezu-standard',
    aliases: ['limezu-standard', 'limezu'],
    ceiling: { uses: PIXEL_USES, audience: 'private', redistribution: 'in-build', attribution: null },
    processing: 'local-only',
    ref: 'LimeZu Modern Farm licence',
    note: 'Use and edits allowed in projects; credit appreciated; no resale or redistribution of assets.',
    confirmed: { by: 'kevin', on: '2026-11-01' },
  },
  {
    id: 'LicenseRef-pixelfrog-enemy',
    aliases: [],
    ceiling: { uses: ALL_USES, audience: 'private', redistribution: 'none', attribution: null },
    processing: 'local-only',
    ref: 'Pixel Frog Tiny Swords product page, license section',
    note: 'Owned Enemy Pack: standing private use in invite-only games; standalone redistribution is prohibited.',
    confirmed: { by: 'kevin', on: '2026-10-30' },
  },
  {
    id: 'LicenseRef-pixelfrog-free',
    aliases: [],
    ceiling: { uses: ALL_USES, audience: 'public', redistribution: 'in-build', attribution: null },
    processing: 'local-only',
    ref: 'Pixel Frog Tiny Swords product page, license section',
    note: 'Game use and modification allowed; standalone redistribution, resale and repackaging prohibited.',
    confirmed: { by: 'kevin', on: '2026-11-28' },
  },
  {
    id: 'LicenseRef-pixelfrog-warfare',
    aliases: [],
    ceiling: { uses: ALL_USES, audience: 'private', redistribution: 'none', attribution: null },
    processing: 'local-only',
    ref: 'Pixel Frog Tiny Swords: Warfare product page, license section',
    note: 'Owned Warfare expansion: standing private use in invite-only games; standalone redistribution is prohibited.',
    confirmed: { by: 'kevin', on: '2026-10-30' },
  },
  {
    id: 'LicenseRef-Pixabay-Content-License',
    aliases: [],
    ceiling: { uses: ['in-game'], audience: 'private', redistribution: 'in-build', attribution: null },
    processing: 'local-only',
    ref: 'https://pixabay.com/service/license-summary/',
    note: 'No standalone distribution. Handheld decision D23 provisionally allows the reviewed Blobs soundtrack in personal builds.',
  },
  {
    id: 'LicenseRef-Quaternius-QAL-1.0',
    aliases: [],
    ceiling: { uses: ALL_USES, audience: 'public', redistribution: 'in-build', attribution: null },
    processing: 'local-only',
    ref: 'License.txt',
    note: 'Quaternius Asset License v1.0. Project use and modification are approved. Standalone resale or distribution is prohibited.',
  },
  {
    id: 'LicenseRef-royalty-free-no-resale',
    aliases: [],
    ceiling: { uses: ALL_USES, audience: 'public', redistribution: 'in-build', attribution: null },
    processing: 'local-only',
    ref: 'License.txt',
    note: 'Approved at intake for the John Carroll Orc Voice Pack. Project use is permitted. Resale and inclusion in other asset packs are prohibited.',
  },
  {
    id: 'LicenseRef-smallscaleint-itch',
    aliases: ['smallscaleint-itch'],
    ceiling: { uses: PIXEL_USES, audience: 'private', redistribution: 'in-build', attribution: null },
    processing: 'local-only',
    ref: 'itch.io store page',
    note: 'Private SmallScaleInt purchase; use only in builds, never redistribute raw files, and process locally.',
    confirmed: { by: 'kevin', on: '2026-11-01' },
  },
  {
    id: 'LicenseRef-sidetrax-royalty-free',
    aliases: ['sidetrax-royalty-free'],
    ceiling: {
      uses: ['in-game'],
      audience: 'private',
      redistribution: 'in-build',
      attribution: null,
      forbids: ['edit-audio', 'derive-audio'],
    },
    processing: 'local-only',
    ref: 'https://www.sidetrax.co.uk/page-21/terms.php',
    note: 'Use in games, one user, no redistribution outside the project; editing and derivatives not granted. Kevin interprets vision-input as local models only.',
    confirmed: { by: 'kevin', on: '2026-10-27' },
  },
  {
    id: 'LicenseRef-Sonniss-GDC',
    aliases: ['sonniss-gdc'],
    ceiling: {
      uses: ['in-game', 'placeholder', 'edit-audio', 'vision-input'],
      audience: 'private',
      redistribution: 'in-build',
      attribution: null,
      forbids: ['derive-audio'],
    },
    processing: 'local-only',
    ref: 'License - GDC Game Audio.pdf',
    note: 'Sonniss #GameAudioGDC EULA: use and modify in any project, no attribution, no resale as they come, no AI training or usage; derive-audio covers AI conditioning, so it stays forbidden.',
  },
  {
    id: 'LicenseRef-synty-personal',
    aliases: ['synty-personal'],
    ceiling: { uses: ALL_USES, audience: 'private', redistribution: 'in-build', attribution: null },
    processing: 'local-only',
    ref: 'Synty EULA (personal purchase); B11 policy',
    note: "Kevin's instance and private repos only; raw files never committed or shared. Check the EULA before anything public.",
    confirmed: { by: 'kevin', on: '2026-10-26' },
  },
  {
    id: 'LicenseRef-untiedgames',
    aliases: [],
    ceiling: {
      uses: ['in-game', 'placeholder', 'derive-layout', 'vision-input'],
      audience: 'public',
      redistribution: 'in-build',
      attribution: 'Super Pixel Effects Gigapack - Will Tice / unTied Games',
    },
    processing: 'local-only',
    ref: 'License.txt',
    note: 'Approved for project use with credit. Standalone distribution, bundling with game-making tools, and AI training are prohibited.',
  },
  {
    id: 'MIT',
    aliases: ['mit-license'],
    ceiling: {
      uses: ALL_USES,
      audience: 'public',
      redistribution: 'free',
      attribution: 'Keep the MIT copyright and permission notice',
    },
    processing: 'any',
    ref: 'LICENSE',
    note: 'MIT: use, copy, modify and redistribute, keeping the copyright and permission notice. Tool and code-library cards (#1617).',
  },
  {
    id: 'NOASSERTION',
    aliases: ['unknown-itch-free'],
    ceiling: { uses: ['vision-input'], audience: 'private', redistribution: 'none', attribution: null },
    processing: 'local-only',
    ref: 'none',
    note: 'No licence found: the strict default basis only.',
  },
  {
    id: 'OFL-1.1',
    aliases: [],
    ceiling: {
      uses: ALL_USES,
      audience: 'public',
      redistribution: 'free',
      attribution: 'Keep the font copyright notice and the SIL Open Font License',
    },
    processing: 'any',
    ref: 'https://openfontlicense.org/open-font-license-official-text/',
    note: 'Fonts may be bundled with software under the OFL. No sale by itself or reserved names for modified fonts without permission.',
  },
];

/** The row whose id or alias is `value`, ignoring case. */
export function licenseFor(value: string): LicenseRow | undefined {
  const key = value.toLowerCase();
  return LICENSES.find(
    (row) => row.id.toLowerCase() === key || row.aliases.some((alias) => alias.toLowerCase() === key),
  );
}
