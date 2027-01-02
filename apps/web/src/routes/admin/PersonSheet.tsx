import { useId, useState } from 'react';

import { GlassButton, GlassInput, GlassOrb, GlassProgress, GlassRow } from '../../components/glass/Glass';
import { userInitial } from '../../components/glass/GlassUserList';
import { Icon } from '../../components/Icon';
import { SettingsSheet } from '../settings/SettingsSheet';
import { hasJoined, personName, RoleChoice, sentText, signedInText } from './glass-users-parts';
import { dollars, dollarText, parseDollars } from './money';
import type { AdminAllowedUser, AdminBudgetAccount, AllowListRole } from './types';
import './person-sheet.css';

/** What Save changes; a part that stays as it was is left out. */
export type PersonChange = {
  role?: AllowListRole;
  /** `null`: no limit. */
  newGames?: number | null;
  daily?: { userId: string; microUsd: number };
};

/** One more than the most games a week is no limit at all. */
const MOST_GAMES = 20;
/** What a role may start while nobody set a limit (`weeklyLimits` in the API). */
const usualGames = (role: AdminAllowedUser['role']) => (role === 'admin' ? null : 2);

/** One person: the role, what they may use, and Remove (the PeoplePerson board). */
export function PersonSheet({
  person,
  account,
  accountFailed,
  own,
  busy,
  failed,
  onSave,
  onRemove,
  onClose,
}: {
  person: AdminAllowedUser;
  account?: AdminBudgetAccount;
  accountFailed: boolean;
  /** Your own sheet has the limits alone: nobody changes their own role or removes themselves. */
  own: boolean;
  busy: boolean;
  failed: boolean;
  onSave(change: PersonChange): Promise<unknown>;
  onRemove(): void;
  onClose(): void;
}) {
  const formId = useId();
  const savedGames = person.weeklyBudget?.newGames ?? null;
  const savedDaily = account ? dollarText(account.dailyMicroUsd) : '';
  // Only what was changed here. The rest is what is saved now, which may load or change while this is open.
  const [draft, setDraft] = useState<{ role?: AllowListRole; games?: number | null; daily?: string }>({});
  const { role = person.role, daily = savedDaily } = draft;
  // Without a limit of its own a person gets the new role's, so what is shown is sent along with the role.
  const followsRole = savedGames === usualGames(person.role) && savedGames !== usualGames(role);
  const { games = followsRole ? usualGames(role) : savedGames } = draft;
  const setGames = (next: number | null) => setDraft({ ...draft, games: next });
  // A failure from an earlier save is not about this one.
  const [sent, setSent] = useState(false);
  const microUsd = parseDollars(daily);
  const limits = role !== 'player';
  const wrongDaily = limits && account !== undefined && microUsd === null;
  const when = hasJoined(person) ? signedInText(person) : sentText(person, false);
  const save = (
    <GlassButton
      size="sm"
      tone="go"
      labelStyle="display"
      type="submit"
      form={formId}
      block
      disabled={busy || wrongDaily}
    >
      Save
    </GlassButton>
  );
  return (
    <SettingsSheet
      title={personName(person)}
      lead={
        <span className="ogm-user-avatar person-avatar" data-role={person.role} aria-hidden="true">
          {userInitial(personName(person))}
        </span>
      }
      detail={[person.name && person.email, when].filter(Boolean).join(' · ')}
      saving={sent && busy}
      onClose={onClose}
      actions={
        own ? (
          save
        ) : (
          <div className="settings-sheet-two">
            <GlassButton
              size="sm"
              tone="ghost"
              accent="danger"
              className="person-remove"
              labelStyle="display"
              disabled={busy}
              onClick={onRemove}
            >
              Remove
            </GlassButton>
            {save}
          </div>
        )
      }
    >
      <form
        id={formId}
        className="people-sheet"
        onSubmit={(event) => {
          event.preventDefault();
          if (wrongDaily) return;
          const change: PersonChange = {};
          if (role !== person.role && role !== 'qa') change.role = role;
          if (limits && (followsRole || games !== savedGames)) change.newGames = games;
          if (limits && account && draft.daily !== undefined && microUsd !== null && microUsd !== account.dailyMicroUsd)
            change.daily = { userId: account.userId, microUsd };
          setSent(true);
          void onSave(change)
            .then(onClose)
            .catch(() => {});
        }}
      >
        {!own && role !== 'qa' && (
          <RoleChoice value={role} disabled={busy} onChange={(next) => setDraft({ ...draft, role: next })} />
        )}
        {limits && (
          <section className="people-sheet" aria-label="Limits">
            <h3 className="settings-cap">Limits</h3>
            <div className="settings-group">
              <GlassRow className="settings-row person-weekly">
                <span className="settings-grow">New games a week</span>
                <span className="person-steps">
                  <GlassOrb
                    size="sm"
                    aria-label="Fewer"
                    disabled={busy || games === 0}
                    onClick={() => setGames(games === null ? MOST_GAMES : games - 1)}
                  >
                    <Icon name="minus" />
                  </GlassOrb>
                  <output className="person-games">{games ?? 'No limit'}</output>
                  <GlassOrb
                    size="sm"
                    aria-label="More"
                    disabled={busy || games === null}
                    onClick={() => setGames(games === null || games === MOST_GAMES ? null : games + 1)}
                  >
                    <Icon name="plus" />
                  </GlassOrb>
                </span>
              </GlassRow>
              {account && (
                <GlassRow className="settings-row person-daily">
                  <span className="settings-grow">Most in a day</span>
                  <GlassInput
                    variant="flat"
                    aria-label="Most in a day"
                    inputMode="decimal"
                    aria-invalid={wrongDaily}
                    disabled={busy}
                    value={daily}
                    onChange={(event) => setDraft({ ...draft, daily: event.target.value })}
                  />
                  {account.dailyMicroUsd > 0 && (
                    <GlassProgress
                      label="Left today"
                      tone="minerals"
                      value={Math.round((account.remainingMicroUsd / account.dailyMicroUsd) * 100)}
                    />
                  )}
                  <small>{dollars(account.remainingMicroUsd)} left today</small>
                </GlassRow>
              )}
            </div>
            {accountFailed && <p role="alert">Couldn’t load the most in a day.</p>}
          </section>
        )}
        {sent && failed && <p role="alert">Change could not be saved. Try again.</p>}
      </form>
    </SettingsSheet>
  );
}
