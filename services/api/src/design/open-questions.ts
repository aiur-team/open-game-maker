import { ReapplyReportSchema, type Branch, type Patch, type ReapplyReport } from '@ogm/contracts';
import type { Sqlite } from '@ogm/db';

/** Where the design keeps the value of a key such as `world.gravity@global`. */
function pathOf(key: string): string[] {
  const at = key.lastIndexOf('@');
  const [control, target] = [key.slice(0, at), key.slice(at + 1)];
  return target === 'global' ? ['globals', control] : ['entities', target, 'props', control];
}

/**
 * A change of the design makes every report on a build still to come out of date. The one on the build the branch is on
 * holds what its maker has not answered yet: a question stays until its own value is changed.
 */
export function keepOpenQuestions(sqlite: Sqlite, branch: Branch, patches: readonly Patch[]): void {
  sqlite
    .prepare('DELETE FROM reapply_reports WHERE branch_id = ? AND to_build_id IS NOT ?')
    .run(branch.id, branch.latestBuildId);
  const stored = sqlite
    .prepare<[string], { report_json: string }>('SELECT report_json FROM reapply_reports WHERE branch_id = ?')
    .get(branch.id);
  if (!stored) return;
  const report = ReapplyReportSchema.parse(JSON.parse(stored.report_json));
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
