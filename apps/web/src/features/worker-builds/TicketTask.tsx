import { GlassTaskSection } from '../../components/glass';
import type { TicketDetailView } from './TicketDetail';

/**
 * What a task with no workflow asks for (#3661). A request typed in chat is its own title, scope and acceptance, so a
 * line already shown above is not repeated.
 */
export function TicketTask({ plan, title }: { plan: NonNullable<TicketDetailView['plan']>; title: string }) {
  const shown = new Set([title]);
  const fresh = (lines: string[]) => lines.filter((line) => !shown.has(line) && shown.add(line));
  const sections = [
    ['Scope', fresh(plan.included)],
    ['Not included', fresh(plan.excluded)],
    ['Done when', fresh(plan.acceptance)],
  ] as const;
  return sections.map(
    ([label, lines]) =>
      lines.length > 0 && (
        <GlassTaskSection key={label} label={label}>
          <ul className="well plan-lines">
            {lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </GlassTaskSection>
      ),
  );
}
