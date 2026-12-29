import { AGENTS_INDEX } from '@ogm/game-repo-template';

export const AGENTS_MD = `Load the gm-core skill first.

# Game Maker repo

Follow gm-core's router and load only the skill needed for the current step.
Keep the game brief in control of theme, art, names, palette, and mechanics.
Done means \`gm check\`, \`gm test\`, and \`gm run\` are green.
After every \`gm run\`, post one still or clip with \`gm chat post\`.
Install dependencies only with \`pnpm install --offline --frozen-lockfile\`.

${AGENTS_INDEX}`;
