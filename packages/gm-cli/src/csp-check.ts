import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { cspProblemsInCss, cspProblemsInHtml } from '@ogm/contracts';

export { cspProblemsInHtml, htmlAttributes } from '@ogm/contracts';

function distFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return distFiles(path);
    return entry.isFile() && /\.(?:html?|css)$/iu.test(entry.name) ? [path] : [];
  });
}

/**
 * Every HTML page and stylesheet in a built game, checked against the games host's CSP. Loads made from scripts are
 * left to the capture gates, which run the build under the same CSP.
 */
export function checkDistCsp(dist: string): string[] {
  return distFiles(dist).flatMap((file) =>
    (/\.css$/iu.test(file) ? cspProblemsInCss : cspProblemsInHtml)(readFileSync(file, 'utf8')).map(
      (problem) =>
        `dist/${relative(dist, file).split('\\').join('/')} has ${problem}, which the games host's CSP blocks`,
    ),
  );
}
