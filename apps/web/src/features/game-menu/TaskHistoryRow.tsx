import { GlassTaskPast } from '../../components/glass';
import { choiceLabel, choiceTone } from '../worker-builds/decision-choice';
import { reviewAge } from './review-age';
import type { TaskHistoryItem } from './taskHistory';

/** An earlier round or answer: AppTaskScopes' check tile, the choice and `Round n · age`. */
export function TaskHistoryRow({ item, now }: { item: TaskHistoryItem; now: number }) {
  const changes = item.choice !== undefined && choiceTone(item.choice) === 'wait';
  return (
    <GlassTaskPast
      question={item.title}
      verdict={changes ? choiceLabel(item.choice!) : item.choice}
      verdictTone={changes ? 'wait' : 'done'}
      when={[item.summary, reviewAge(item.at, now)].filter(Boolean).join(' · ') || undefined}
    />
  );
}
