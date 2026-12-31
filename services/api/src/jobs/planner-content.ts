/** A planner child's plan as text to compare, without the base the planner started from. */
export function plannerContent(plan: unknown): string {
  const copy = { ...(plan as Record<string, unknown>) };
  delete copy._plannerBase;
  return JSON.stringify(copy);
}
