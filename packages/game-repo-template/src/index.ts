import { renderRepoTemplate, type RepoTemplate, type TemplateCtx } from './repo.js';

export { derivativeFailures, derivativeSourceIds, rightsEscalate, type DerivativeSource } from './derivative-rights.js';

export { renderDaemonFiles, sparsePaths, type DaemonFiles, type DaemonFilesContext } from './daemon-files.js';
export { renderInstanceTemplate, type InstanceTemplate } from './instance.js';
export type { PinnedManifest } from './core-pin.js';
export { AGENTS_INDEX, CLAUDE_MD, renderOwnGame, type OwnGame } from './own-game.js';
export { renderMovedGame, type MovedGame } from './moved-game.js';
export {
  newGameStarterDirectory,
  readNewGameStarter,
  renderNewGameRepository,
  writeNewGameStarter,
  type NewGameStarter,
} from './new-game.js';
export { DAEMON_LABEL_SUFFIXES, LABELS, isDaemonLabel, STATE_SUFFIXES, type TemplateLabel } from './labels.js';
export {
  parseTemplateRef,
  renderRepoTemplate,
  renderStandaloneTemplate,
  REQUIRED_CHECKS,
  type Engine,
  type FileMode,
  type RepoTemplate,
  type StandaloneCtx,
  type StandaloneFile,
  type StandaloneTemplate,
  type StandaloneUpstreamPin,
  type TemplateCtx,
  type TemplateFile,
} from './repo.js';
export {
  areaText,
  gameLabelSkills,
  parseAreas,
  parseRoles,
  PRELOAD_MAX_BYTES,
  readAreas,
  readRoles,
  ROLES_PATH,
  skillsConfig,
  type Area,
  type GameSkills,
  type Role,
  type SkillsConfig,
} from './roles.js';
export {
  ALIASES_PATH,
  currentLabels,
  currentSkills,
  parseLabelAliases,
  parseSkillAliases,
  readLabelAliases,
  readSkillAliases,
  skillAlias,
  type LabelAliases,
  type SkillAlias,
  type SkillAliases,
} from './skill-aliases.js';
export { PreloadError, preloadText, type Preload } from './preload.js';
export { labelTickets, readTicket, type Gh, type LabelRun } from './ticket-github.js';
export { missingLabels, UNSURE, type LabelChange, type Ticket } from './ticket-labels.js';
export { SkillLayerError } from './instance-skills.js';
export { skillPack, skillPackVersion, type SkillPack } from './skills.js';
export {
  CAPABILITIES_PATH,
  checkCapabilities,
  parseCapabilities,
  readCapabilities,
  routeAsk,
  routeLabels,
  suggestLabels,
  type Route,
} from './skill-routing.js';

// OGM-035's `TemplateSource` for `game-<engine>@1` refs.
export class GameRepoTemplateSource {
  constructor(private readonly root?: string) {}

  async render(templateRef: string, context: TemplateCtx, coreSha?: string): Promise<RepoTemplate> {
    return renderRepoTemplate(templateRef, context, this.root, coreSha);
  }
}
