import { isDeepStrictEqual } from 'node:util';

import { ReapplyReportSchema, type Branch, type DesignDoc, type Patch, type ReapplyReport } from '@ogm/contracts';
import type { Sqlite } from '@ogm/db';

/** Where the design keeps the value of a key such as `world.gravity@global`. */
function pathOf(key: string): string[] {
  const at = key.lastIndexOf('@');
  const [control, target] = [key.slice(0, at), key.slice(at + 1)];
  return target === 'global' ? ['globals', control] : ['entities', target, 'props', control];
}

/** What the maker has not answered yet about the build the branch is on. */
function openReport(sqlite: Sqlite, { id, latestBuildId }: Branch): ReapplyReport | undefined {
  const row = sqlite
    .prepare<[string, string | null], { report_json: string }>(
      'SELECT report_json FROM reapply_reports WHERE branch_id = ? AND to_build_id = ?',
    )
    .get(id, latestBuildId);
  return row && ReapplyReportSchema.safeParse(JSON.parse(row.report_json)).data;
}

/**
 * A change of the design makes every report on a build still to come out of date. The one on the build the branch is on
 * holds what its maker has not answered yet: a question stays until its own value is changed.
 */
export function keepOpenQuestions(sqlite: Sqlite, branch: Branch, patches: readonly Patch[]): void {
  const report = openReport(sqlite, branch);
  sqlite
    .prepare('DELETE FROM reapply_reports WHERE branch_id = ? AND to_build_id IS NOT ?')
    .run(branch.id, report ? branch.latestBuildId : null);
  if (!report) return;
  const isOpen = ({ key }: { key: string }) => {
    const path = pathOf(key);
    return !patches.some((patch) =>
      path.every((part, at) => at >= patch.path.length || String(patch.path[at]) === part),
    );
  };
  const open: ReapplyReport = {
    ...report,
    needsChoice: report.needsChoice.filter(isOpen),
    conflicts: report.conflicts.filter(isOpen),
  };
  sqlite.prepare('UPDATE reapply_reports SET report_json = ? WHERE branch_id = ?').run(JSON.stringify(open), branch.id);
}

/**
 * Takes the unanswered questions along to a newer build. It may have the same value as the build before it, and then
 * nothing of its own to ask.
 */
export function askAgain(sqlite: Sqlite, branch: Branch, report: ReapplyReport, doc: DesignDoc): void {
  if (report.toBuildId === branch.latestBuildId) return;
  for (const { key: was, mine } of openReport(sqlite, branch)?.conflicts ?? []) {
    const key = report.renamed.find(({ from }) => from === was)?.to ?? was;
    const inDoc = (at: unknown, part: string) => (at as Record<string, unknown> | undefined)?.[part];
    const builder = pathOf(key).reduce<unknown>(inDoc, doc) ?? null;
    const isSettled = [...report.needsChoice, ...report.conflicts, ...report.dropped].some((item) => item.key === key);
    if (isSettled || !(was !== key || report.carried.includes(key)) || isDeepStrictEqual(builder, mine)) continue;
    report.carried = report.carried.filter((carried) => carried !== key);
    report.conflicts.push({ key, mine, builder });
  }
}
