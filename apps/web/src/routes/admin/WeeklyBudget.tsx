import { useState } from 'react';
import type { AdminAllowedUser } from './types';
import { GlassButton, GlassInput } from '../../components/glass/Glass';

export function WeeklyBudget({
  user,
  busy,
  onSave,
}: {
  user: AdminAllowedUser;
  busy: boolean;
  onSave(user: AdminAllowedUser, budget: { newGames: number | null }): void;
}) {
  const initial = user.weeklyBudget ?? { newGames: 2 };
  const [newGames, setNewGames] = useState(initial.newGames?.toString() ?? '');
  return (
    <form
      className="admin-budget-form"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(user, { newGames: newGames === '' ? null : Number(newGames) });
      }}
    >
      <GlassInput
        aria-label={`Weekly new games for ${user.email}`}
        type="number"
        placeholder="Unlimited"
        min="0"
        step="1"
        value={newGames}
        onChange={(event) => setNewGames(event.target.value)}
      />
      <GlassButton size="sm" type="submit" disabled={busy}>
        Save
      </GlassButton>
    </form>
  );
}
