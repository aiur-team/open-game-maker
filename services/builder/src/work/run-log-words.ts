/**
 * Plain words for a worker's run log: what a creator may read of it. Secrets, host paths and raw output never pass:
 * every line the run-log reader returns goes through `plainWords`, and a tool call becomes a short step line chosen
 * from its kind, never from its output.
 */

const MAX_MESSAGE = 4000;
const HIDDEN = '[hidden]';

// Known token shapes first, then anything that looks like an assignment of a secret, then long opaque strings.
const TOKENS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,})/g,
  /\boga1\.agt_[0-9A-Z]{26}(?:\.[A-Za-z0-9_-]+)?/g,
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\bxox[abposr]-[A-Za-z0-9-]{8,}/g,
  /\bA(?:KIA|SIA)[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  /\b(?:bearer|token|basic)\s+[A-Za-z0-9._~+/=-]{12,}/gi,
];
const ASSIGNMENT =
  /\b([A-Za-z0-9_-]*(?:token|secret|password|passwd|api[_-]?key|private[_-]?key|credential|auth)[A-Za-z0-9_-]*)(["'`*_]*\s*[=:][\s"'`*_]*)[^\s"'`,;)]+/gi;
const OPAQUE = /[A-Za-z0-9+/_=-]{32,}/g;
const URL_USER = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi;
const EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const TAILNET = /\b[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.ts\.net\b/gi;
const IP = /\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g;
// Absolute paths under a host's own roots, a home shorthand or a Windows profile: shown as their last segment.
const HOST_PATH =
  /(?<![\w./~$-])(?:~(?=\/)|\$HOME|\/(?:home|Users|root|tmp|var|run|etc|opt|srv|mnt|private|proc|usr|nix|media|Volumes)\b)(?:\/[^\s'"`<>|;,)\]}]*)?|[A-Za-z]:\\(?:Users|Windows)\\[^\s'"`<>|;,)\]}]*/g;
const FILE_URL = /\bfile:\/\/(?:localhost)?(?=\/|[A-Za-z]:)/gi;
const HOME_ROOT = /^\/(?:home|Users)\/[^/]+\/?$|^[A-Za-z]:\\Users\\[^\\]+\\?$/;
const FENCE = /```[\s\S]*?(?:```|$)/g;

const lastSegment = (path: string) =>
  path
    .replace(/[/\\]+$/u, '')
    .split(/[/\\]/u)
    .pop() ?? '';

function opaque(value: string): string {
  // A path is judged segment by segment; a word joined by dashes is not a secret, a long mix of letters and digits is.
  if (value.includes('/'))
    return value
      .split('/')
      .map((part) => (part.length >= 32 ? opaque(part) : part))
      .join('/');
  const digits = value.replace(/\D/g, '').length;
  return digits >= 4 && /[A-Za-z]/.test(value) ? HIDDEN : value;
}

/**
 * Removes secrets, host names, addresses and host paths from `text`; `root` (the run's workspace) is stripped so a
 * file inside it reads by its repository path.
 */
export function plainWords(text: string, root?: string): string {
  let out = text;
  if (root && root.length > 1)
    out = out
      .split(`${root.replace(/\/+$/u, '')}/`)
      .join('')
      .split(root)
      .join('');
  for (const token of TOKENS) out = out.replace(token, HIDDEN);
  out = out.replace(ASSIGNMENT, (_all, name: string, joiner: string) => `${name}${joiner}${HIDDEN}`);
  out = out.replace(URL_USER, '$1');
  out = out.replace(EMAIL, HIDDEN);
  out = out.replace(TAILNET, HIDDEN);
  out = out.replace(IP, HIDDEN);
  // A file URL is a host path too; a bare home folder is its owner's account name, so it is hidden, not shortened.
  out = out.replace(FILE_URL, '');
  out = out.replace(HOST_PATH, (path) =>
    HOME_ROOT.test(path) ? HIDDEN : lastSegment(path.replace(/^~|^\$HOME/u, '')) || HIDDEN,
  );
  out = out.replace(OPAQUE, opaque);
  return out;
}

// The words left when formatting is taken away: a heading or list item keeps its own line, a link its name and address.
function markdownWords(text: string): string {
  let words = text
    .replace(/^[ \t]*(?:>[ \t]*)+/gm, '')
    .replace(/^[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*$(?:\n|$)/gm, '')
    .replace(/^[ \t]*#{1,6}[ \t]+([^\n]*?)(?:[ \t]+#+[ \t]*)?$/gm, '$1')
    .replace(/^[ \t]*(?:[-+*]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/gm, '')
    .replace(/!?\[(?!hidden\])([^\]\n]+)\]\(([^)\n]+)\)/g, '$1 ($2)')
    .replace(/`+/g, '');
  // Nested emphasis may expose another pair of delimiters when the outer pair is stripped.
  let previous: string;
  do {
    previous = words;
    words = words
      .replace(/(\*{1,3}|~~)(?=\S)([\s\S]+?)(?<=\S)\1/g, '$2')
      .replace(/(?<![\w./-])(_{1,3})(?=\S)([\s\S]+?)(?<=\S)\1(?![\w/-]|\.\w)/g, '$2');
  } while (words !== previous);
  return words.replace(/\\([!-/:-@[-`{-~])/g, '$1');
}

// Ticket states that are useful to the creator, phrased as the task detail describes them.
const STATES: Record<string, string> = {
  todo: 'waiting to start',
  queued: 'waiting to start',
  'in-progress': 'working',
  'ci-wait': 'waiting for checks',
  'human-review': 'needs review',
  rework: 'making corrections',
  merging: 'finishing the changes',
  parked: 'on hold',
  blocked: 'blocked',
  paused: 'paused',
  error: 'stopped due to a problem',
  done: 'done',
  cancelled: 'stopped',
  canceled: 'stopped',
};
const STATE_LABEL = new RegExp('(?<![\\w./-])[\\w-]+:(' + Object.keys(STATES).join('|') + ')(?![\\w/-]|\\.\\w)', 'gi');
const STATE_WORD = /(?<![\w./:-])(?:ci[-_]wait|human[-_]review|in[-_]progress)(?![\w/-]|\.\w)/gi;
const INTERNAL_LABEL =
  /(?<![\w./-])(?:agent|game|role|priority|phase|feature|lane|look|design|hold|build-lane|pc|nuc|source|slot|complexity|model):[\w*.-]+/i;
const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });

function ticketWords(text: string): string {
  return [...sentences.segment(text)]
    .map(({ segment }) => {
      if (/^\s*labels?:/i.test(segment)) return '';
      const words = segment
        .replace(STATE_LABEL, (_match, state: string) => STATES[state.toLowerCase()]!)
        .replace(STATE_WORD, (state) => STATES[state.toLowerCase().replace('_', '-')]!)
        .replace(/(?<![\w./-])look:approved\b/gi, 'an approved look')
        .replace(/(?<![\w./-])design:approved\b/gi, 'an approved design');
      return INTERNAL_LABEL.test(words) ? '' : words;
    })
    .join('');
}

const LINE_MARK = /^[ \t]*(?:>[ \t]*)*(?:#{1,6}[ \t]+|(?:[-+*]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/;

// Says a line's ticket states in plain words. A line that names one loses its inline marks, so a dropped sentence
// cannot leave half a pair behind; it keeps its list, heading or quote mark. Every other line is left as written.
function ticketLine(line: string): string[] {
  const mark = LINE_MARK.exec(line)![0];
  const plain = markdownWords(line.slice(mark.length));
  const words = plain.startsWith('|') ? plain.split('|').map(ticketWords).join('|') : ticketWords(plain);
  if (words === plain) return [line];
  return words.trim() ? [mark + words] : [];
}

/** An agent message as the creator reads it: Markdown kept, code blocks dropped, filtered, made readable and capped. */
export function messageWords(text: string, root?: string): string {
  const source = text.replace(FENCE, '');
  const kept = plainWords(source, root);
  // Formatting can hide a secret from the filter (`ghp_ab**cd**`) that reads whole once formatted: then the message
  // goes without its Markdown.
  const plain = plainWords(markdownWords(source), root);
  const safe = markdownWords(kept) === plain ? kept : plain;
  const words = plainWords(safe.split('\n').flatMap(ticketLine).join('\n'), root)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return words.length > MAX_MESSAGE ? `${words.slice(0, MAX_MESSAGE).trimEnd()}…` : words;
}

/** One step: a verb and, for reads and changes, the files it touched. */
export type Step = { verb: string; file?: string };

// What a shell command was for, most telling first; the command text itself is never shown.
const COMMANDS: [RegExp, string][] = [
  [/\bgh\s+pr\s+ready\b/, 'Marked the pull request ready for review'],
  [/\bgh\s+pr\s+create\b/, 'Opened a pull request'],
  [/\bgh\s+pr\s+review\b|\bgm\s+(?:review\s+post|decide|decisions\s+raise|chat\s+post)\b/, 'Sent work for review'],
  [/\bgit\s+push\b/, 'Pushed changes'],
  [/\bgit\s+commit\b/, 'Saved a commit'],
  [
    /\b(?:vitest|jest|pytest|playwright\s+test|mix\s+test|(?:pnpm|npm|yarn)\b[^|;&]*\btest\b|gm\s+(?:test|qa))\b/,
    'Ran tests',
  ],
  [/\btsc\b|\btypecheck\b/, 'Checked types'],
  [/\b(?:eslint|prettier|lint|source-size|ui-lint|pr-check)\b|\bgm\s+check\b/, 'Ran checks'],
  [/\bgm\s+(?:look|run|design\s+(?:compare|parity))\b|\bscreenshot\b/, 'Captured screenshots'],
  [/\b(?:(?:pnpm|npm|yarn)\b[^|;&]*\bbuild\b|vite\s+build|gm\s+live-build)\b/, 'Built the app'],
  [/\bgit\s+(?:fetch|pull|rebase|merge|checkout|switch)\b/, 'Updated the branch'],
  [/\bgh\s+(?:issue|pr|api|search|run)\b/, 'Read the ticket and related work'],
  [/\bsed\s+-i\b|\bapply_patch\b|\bpython3?\b[^|;&]*\bwrite\b|>\s*\S+\.\w+/, 'Changed files'],
  [/\b(?:cat|sed|head|tail|grep|rg|find|ls|wc|tree|git\s+(?:log|diff|show|status|grep))\b/, 'Looked through the code'],
];

export function commandStep(command: string): Step {
  return { verb: COMMANDS.find(([pattern]) => pattern.test(command))?.[1] ?? 'Ran a command' };
}

// A file a tool named, by its repository path when inside the workspace, else by name; never a host path.
export function fileName(path: unknown, root?: string): string | undefined {
  if (typeof path !== 'string' || !path.trim()) return undefined;
  const base = root ? root.replace(/\/+$/u, '') + '/' : undefined;
  const shown = base && path.startsWith(base) ? path.slice(base.length) : lastSegment(path);
  return plainWords(shown, root) || undefined;
}

/** A Claude tool call as a step, or null for bookkeeping tools a creator has no use for. */
export function toolStep(name: string, input: Record<string, unknown>, root?: string): Step | null {
  switch (name) {
    case 'Read':
      return { verb: 'Read', file: fileName(input.file_path, root) };
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit':
      return { verb: 'Changed', file: fileName(input.file_path ?? input.notebook_path, root) };
    case 'Bash':
      return commandStep(typeof input.command === 'string' ? input.command : '');
    case 'Grep':
    case 'Glob':
      return { verb: 'Looked through the code' };
    case 'WebSearch':
    case 'WebFetch':
      return { verb: 'Searched the web' };
    case 'Skill':
      return {
        verb: 'Followed',
        file: typeof input.skill === 'string' ? `the ${plainWords(input.skill)} guide` : 'a guide',
      };
    case 'Agent':
    case 'Task':
      return { verb: 'Asked a helper agent' };
    default:
      return null;
  }
}

/** Consecutive steps with one verb read as one line: "Read a.ts, b.ts and 3 more". */
export function stepText(verb: string, files: string[]): string {
  if (!files.length) return verb;
  const shown = files.slice(0, 3).join(', ');
  return files.length > 3 ? `${verb} ${shown} and ${files.length - 3} more` : `${verb} ${shown}`;
}
