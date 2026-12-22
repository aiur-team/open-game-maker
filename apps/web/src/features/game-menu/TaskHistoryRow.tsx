import { GlassTaskPast } from '../../components/glass';
import { reviewAge } from './review-age';
import type { TaskHistoryItem } from './taskHistory';

/** An earlier round or answer: AppTaskScopes' check tile, the choice and `Round n · age`. */
export function TaskHistoryRow({ item, now }: { item: TaskHistoryItem; now: number }) {
  return (
    <GlassTaskPast
      question={item.title}
      verdict={item.choice}
      when={[item.summary, reviewAge(item.at, now)].filter(Boolean).join(' · ') || undefined}
    />
  );
}
