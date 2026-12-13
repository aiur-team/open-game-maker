import type { Activity, BuildTimeline, Job, Rollup } from '@ogm/contracts';

export const adminActivities = [
  'asset_pipeline',
  'level_building',
  'gameplay_code',
  'animation_vfx',
  'audio',
  'ui_hud',
  'playtesting',
  'deploy_release',
  'writing',
] as const satisfies readonly Activity[];

export type AdminMe = {
  user: { id: string; email: string };
  platformRole: 'maintainer' | 'admin' | 'qa' | 'none';
  capability: 'creator' | 'player';
  commandOwner?: boolean;
};

export type AllowListRole = 'player' | 'maker' | 'admin';

// One row of `GET /admin/users`: the instance sign-in allow list.
export type AdminAllowedUser = {
  email: string;
  role: AllowListRole | 'qa';
  addedBy: string;
  addedAt: string;
  lastSignInAt: string | null;
  name?: string | null;
  weeklyBudget?: { newGames: number | null; edits: number | null };
};

export type AdminInvitation = {
  id: string;
  kind: 'play' | 'room';
  email: string;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
};

export type AdminSettings = {
  resetZone: string;
  unitLabel: string;
  microUsdPerUnit: number;
  platformCapMicroUsd: number;
  slots: { new_game: number; edit: number };
  hardCapMultiplier: number;
};

export type AdminBudgetAccount = {
  userId: string;
  email: string;
  role: AllowListRole;
  dailyMicroUsd: number;
  remainingMicroUsd: number;
};

export type AdminBudget = {
  dayMicroUsd: number;
  platformCapMicroUsd: number;
  resetsAt: string;
  unitLabel: string;
  microUsdPerUnit: number;
  slots: { new_game: number; edit: number };
  inUse: { new_game: number; edit: number };
  queued: string[];
  accounts: AdminBudgetAccount[];
};

type AdminGameSummary = {
  id: string;
  ownerId: string;
  title: string;
  visibility: 'listed' | 'private';
  releaseState?: 'released' | 'coming_soon';
  repoVisibility: 'public' | 'private';
  createdAt: string;
  delistedAt: string | null;
};

export type AdminGame = AdminGameSummary & {
  publishedReleaseId: string | null;
  publishedVersion: string | null;
};

export type AdminImportGameInput = {
  title: string;
  ownerId?: string;
  repo: { owner: string; name: string; path: string };
  daemon: { port: number; checkoutPath: string };
  visibility: AdminGame['visibility'];
  repoVisibility: AdminGame['repoVisibility'];
};

export type AdminImportGameResult = AdminGameSummary & {
  slug: string;
  repo: { owner: string; name: string; url: string } | null;
  descriptionCheck: 'declared' | 'unchecked';
  daemon: { slug: string; port: number; repo: string; checkoutPath: string };
};

export type AdminMailMessage = {
  id: string;
  to: string;
  subject: string;
  text: string;
  createdAt: string;
  openedAt: string | null;
};

export type IntakeDrop = {
  dropId: string;
  name: string;
  time: string;
  status: 'queued' | 'imported' | 'awaiting-license' | 'blocked' | 'duplicate';
  collection?: string | null;
  license?: string | null;
  confirmedBy?: string | null;
  date?: string | null;
  problems: number;
};

export type IntakeStatus = { drops: IntakeDrop[]; parseErrors: number };

export type AdminBuild = {
  job: Pick<
    Job,
    | 'id'
    | 'kind'
    | 'state'
    | 'pausedReason'
    | 'hardCapMicroUsd'
    | 'usageMicroUsd'
    | 'createdAt'
    | 'updatedAt'
    | 'terminalAt'
  >;
  game: Pick<AdminGame, 'id' | 'title' | 'ownerId' | 'visibility' | 'delistedAt'>;
  member: { userId: string; email: string | null };
  retries: number;
};

export type AdminBuildData = {
  builds: AdminBuild[];
  games: AdminGame[];
  accounts: Pick<AdminBudgetAccount, 'userId' | 'email'>[];
};

export type RollupRow = { id: string; label: string; rollup: Rollup };
export type { BuildTimeline };
