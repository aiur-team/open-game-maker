import type { ReportApproval } from '@ogm/contracts';

type Diagnostic = ReportApproval['diagnostics'][number];

// Play-menu reports made before this card stored the description and log together. Only split on the
// recognizable generated log header, so an ordinary multi-paragraph report remains the player's words.
const LOG_HEADER =
  /\n\n(?=(?:Snapshot: https?:\/\/[^\n]+\n)?(?:time \d{4}-\d\d-\d\dT[^\n]+\n)?game [^\n]+\nbuild [^\n]+\nmode (?:play|edit)(?:\n|$))/gu;
const TRUNCATED_HEADER =
  /\n\n(?=(?:Snapshot: https?:\/\/[^\n]+\n)?time \d{4}-\d\d-\d\dT[^\n]+\ngame [^\n]+\nbuild [^\n]+(?:\nmode[^\n]*)?$)/u;
const SNAPSHOT_ONLY =
  /\n\n(?=Snapshot: https?:\/\/[^\n]+\?build=[^&\s]+&snapshot=[^&\s]+(?:&scenario=[^&\s]+(?:&seed=\d{1,10})?)?$)/u;
const FIELDS = [
  'bridge error',
  'last error',
  'Snapshot:',
  'time',
  'game',
  'build',
  'mode',
  'page',
  'screen',
  'agent',
  'bridge',
  'load',
  'dropped',
];

export function reportDescription(text: string | null): { text: string; diagnostics: Diagnostic[] } {
  const source = text ?? '';
  const matches = [...source.matchAll(LOG_HEADER)];
  const last =
    matches.at(-1) ?? SNAPSHOT_ONLY.exec(source) ?? (source.length === 2000 ? TRUNCATED_HEADER.exec(source) : null);
  if (last?.index === undefined) return { text: source, diagnostics: [] };
  const diagnostics: Diagnostic[] = [];
  for (const line of source.slice(last.index + 2).split('\n')) {
    const key = FIELDS.find((field) => line.startsWith(`${field} `));
    if (key) diagnostics.push({ key: key === 'Snapshot:' ? 'Snapshot' : key, value: line.slice(key.length + 1) });
    else if (diagnostics.length) diagnostics[diagnostics.length - 1]!.value += `\n${line}`;
  }
  return { text: source.slice(0, last.index), diagnostics };
}

export function reportDevice(agent: string | undefined): string | undefined {
  if (!agent) return undefined;
  const device = /iPhone/u.test(agent)
    ? 'iPhone'
    : /iPad/u.test(agent)
      ? 'iPad'
      : /Android/u.test(agent)
        ? 'Android'
        : /Windows/u.test(agent)
          ? 'Windows'
          : /Macintosh/u.test(agent)
            ? 'Mac'
            : /Linux/u.test(agent)
              ? 'Linux'
              : undefined;
  const browser = /Edg(?:iOS|A)?\//u.test(agent)
    ? 'Edge'
    : /(?:CriOS|Chrome)\//u.test(agent)
      ? 'Chrome'
      : /(?:FxiOS|Firefox)\//u.test(agent)
        ? 'Firefox'
        : /Safari\//u.test(agent) && /Version\//u.test(agent)
          ? 'Safari'
          : undefined;
  return [device, browser].filter(Boolean).join(', ') || undefined;
}
