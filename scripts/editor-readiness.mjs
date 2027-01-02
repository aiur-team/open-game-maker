/**
 * Lists what each game's newest published build gives the editor: `node scripts/editor-readiness.mjs <artifacts dir>`.
 * A published build is `<artifacts dir>/<game>/<build>/` with the `.complete` file that publishing writes last.
 * Exits 1 when a newest build has a control with a `custom` widget: the API then refuses every edit of that build.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const folders = (path) =>
  readdirSync(path, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map(({ name }) => name)
    .sort();

const publishedAt = (path) => statSync(join(path, '.complete'), { throwIfNoEntry: false })?.mtimeMs;

/** The newest published build of a game's folder. */
function newestBuild(game) {
  const builds = folders(game).map((id) => ({ id, at: publishedAt(join(game, id)) }));
  return builds.filter(({ at }) => at !== undefined).sort((a, b) => b.at - a.at)[0]?.id;
}

/** One entry for each game: its newest build, whether that declares categories, and its `custom` controls. */
export function readiness(artifacts) {
  return folders(artifacts).map((game) => {
    const build = newestBuild(join(artifacts, game));
    if (build === undefined) return { game };
    try {
      const manifest = JSON.parse(readFileSync(join(artifacts, game, build, 'manifest.json'), 'utf8'));
      const custom = (manifest.controls ?? []).filter(({ widget }) => widget?.kind === 'custom').map(({ id }) => id);
      return { game, build, categories: manifest.editorCategories !== undefined, custom };
    } catch (error) {
      return { game, build, unread: error.message };
    }
  });
}

const row = ({ game, build, categories, custom, unread }) => {
  if (build === undefined) return [game, 'no build', '-', '-'];
  if (unread !== undefined) return [game, build, 'manifest not read', '-'];
  return [game, build, categories ? 'yes' : 'no', custom.join(', ') || '-'];
};

export function table(entries) {
  const rows = [['game', 'newest build', 'editorCategories', 'custom controls'], ...entries.map(row)];
  const widths = rows[0].map((_, column) => Math.max(...rows.map((cells) => cells[column].length)));
  return rows.map((cells) => cells.map((cell, i) => cell.padEnd(widths[i])).join('  ').trimEnd()).join('\n');
}

/** A build nobody could read is not ready either: it may have such a control. */
export const isReady = (entries) => entries.every(({ custom, unread }) => !custom?.length && unread === undefined);

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const artifacts = process.argv[2];
  if (!artifacts) {
    console.error('Usage: node scripts/editor-readiness.mjs <artifacts dir>');
    process.exit(2);
  }
  const entries = readiness(artifacts);
  console.log(table(entries));
  process.exitCode = isReady(entries) ? 0 : 1;
}
