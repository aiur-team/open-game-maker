/** One case with both its tries: whatever it was doing then, it proves nothing. */
const CASE_MS = 5 * 60_000;

type Plan = {
  dist: string;
  software: boolean;
  sandbox?: boolean;
  only?: string[];
  /**
   * A big game loads its world only now, for minutes on a slow host; a start that ends in a menu has to fail before the
   * case is cut off. Tests wait less for either.
   */
  reachMs?: number;
  caseMs?: number;
};

/** What the input check was started with: the folder for its result, and the plan as JSON. */
export function checkArguments() {
  const [out, planJson] = process.argv.slice(2);
  if (!out || !planJson) throw new Error('missing input check arguments');
  return { out, reachMs: 4 * 60_000, caseMs: CASE_MS, ...(JSON.parse(planJson) as Plan) };
}
