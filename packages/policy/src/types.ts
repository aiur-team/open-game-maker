export const ACTIONS = [
  'game.create',
  'game.edit',
  'game.publish',
  'game.play',
  'game.fork',
  'job.create',
  'job.cancel',
  'job.edit',
  'member.invite',
  'admin.budget.set',
  'report.file',
  'admin.members.manage',
  'admin.settings.set',
  'admin.analytics.read',
  'game.delist',
  'game.flag_abuse',
  'report.view',
  'admin.gameplay.set',
  'admin.game_import.manage',
] as const;

export type Action = (typeof ACTIONS)[number];

export type Actor = {
  userId: string;
  platformRole: 'maintainer' | 'admin' | 'qa' | 'none';
  capability: 'creator' | 'player';
};

export type Resource = {
  gameId?: string;
  /** An owner of the game: the account that asks when it is one, see `ownerFor` in services/api. */
  ownerId?: string;
  visibility?: 'listed' | 'private';
  releaseState?: 'released' | 'coming_soon';
  inviteKind?: 'play' | 'room';
  granted?: boolean;
  gameAccess?: 'hide' | 'play' | 'edit';
  audit?: boolean;
};

export type Authorization = { ok: true; reason?: 'audited' } | { ok: false; reason: string };
