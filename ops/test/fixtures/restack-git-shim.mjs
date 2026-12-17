import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function writeGitShim(shim, realGit, interceptFetch = false, dateFile) {
  const fetch = interceptFetch ? '-n ${fetch:-} || ' : '';
  const datePath = dateFile && `'${dateFile.replaceAll("'", "'\\''")}'`;
  const date = datePath
    ? `if [[ -f ${datePath} ]]; then
  git_date=$(<${datePath})
  export GIT_AUTHOR_DATE=$git_date GIT_COMMITTER_DATE=$git_date
fi
`
    : '';
  writeFileSync(
    join(shim, 'git'),
    `#!/usr/bin/env bash
${date}push= atomic= fetch=
for arg in "$@"; do
  [[ $arg != push ]] || push=1
  [[ $arg != --atomic ]] || atomic=1
  [[ $arg != fetch ]] || fetch=1
done
if [[ ${fetch}( -n \${push:-} && -n \${atomic:-} ) ]]; then exec node "$0.cjs" "$@"; fi
exec '${realGit.replaceAll("'", "'\\''")}' "$@"
`,
    { mode: 0o755 },
  );
}
