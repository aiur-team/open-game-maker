import { createHash } from 'node:crypto';
import { lstat, readFile, writeFile } from 'node:fs/promises';
import { extname, relative, resolve, sep } from 'node:path';

import {
  ASSET_PROVENANCE_SCHEMA,
  assetProvenanceReceiptSchema,
  type AssetProvenanceReceipt,
  type ProvenanceInput,
} from '@ogm/contracts';

import { EXIT, UsageError, type GmCommand, type GmContext } from '../../command.js';
import { assetFolders } from '../../asset-game-paths.js';
import { MIME } from '../../packs/mime.js';
import { repeated } from './register.js';

const FIX = 'gm assets audio-receipt <path> --origin <origin> --out <receipt.json>';

/**
 * How the audio bytes came to exist (#3219). `generated`: a model made them. `synthesis`: a committed script rendered
 * them with no model. `recorded`: a performer or field recording. `imported`: one library file, trimmed or re-encoded.
 * `assembled`: a hand-built mix of library samples.
 */
const ORIGINS = {
  generated: { kind: 'generated', ai: true },
  synthesis: { kind: 'hand-built', ai: false },
  recorded: { kind: 'hand-built', ai: false },
  imported: { kind: 'derivative', ai: false },
  assembled: { kind: 'composition', ai: false },
} as const;
type Origin = keyof typeof ORIGINS;

/** What `request-mock.py --kind voice` keeps beside each line; the line's text stays here, never in the receipt. */
type VoiceRecord = { id?: unknown; kind?: unknown; voice_id?: unknown; voice_model?: unknown };

export type AudioReceiptOptions = {
  origin: Origin;
  path: string;
  sha256: string;
  producer?: string;
  provider?: string;
  model?: string;
  promptRef?: string;
  script?: string;
  revision?: string;
  rights?: string;
  from: string[];
};

/** `<id>`, `<id>=<pin>` or `<id>=<pin>=<member path>`: one contributing library sample or lock entry. */
function source(spec: string): ProvenanceInput {
  const [id, pin, ...member] = spec.split('=');
  return {
    role: 'contributing',
    id: id!,
    ...(pin ? { pin: pin.replace(/^sha256:/, '') } : {}),
    ...(member.length > 0 ? { member: member.join('=') } : {}),
  };
}

function producer(options: AudioReceiptOptions): AssetProvenanceReceipt['producer'] {
  if (options.origin !== 'synthesis') return { type: 'skill', name: options.producer ?? 'gm-audio' };
  if (options.script === undefined || options.revision === undefined) {
    throw new UsageError(
      'a synthesis receipt names its script and revision',
      `${FIX} --script <file> --revision <sha>`,
    );
  }
  return { type: 'tool', name: options.script, version: options.revision };
}

/** Build and validate one `ogm.asset-provenance/1` receipt for an audio output; raw prompts never enter it. */
export function audioReceipt(options: AudioReceiptOptions): AssetProvenanceReceipt {
  const { kind, ai } = ORIGINS[options.origin];
  if (!ai && (options.provider !== undefined || options.model !== undefined || options.promptRef !== undefined)) {
    throw new UsageError(`a ${options.origin} receipt cannot name a model or prompt`, 'use --origin generated');
  }
  if (ai && options.model === undefined) {
    throw new UsageError('a generated receipt names its model', `${FIX} --provider <name> --model <id>`);
  }
  const inputs = options.from.map(source);
  /* A voice, performer or model output without its rights locator stays draft-only until that evidence exists. */
  const needsRights = options.origin === 'generated' || options.origin === 'recorded';
  const candidate = {
    schema: ASSET_PROVENANCE_SCHEMA,
    kind,
    producer: producer(options),
    ai_generated: ai,
    ...(ai ? { model: { ...(options.provider ? { provider: options.provider } : {}), name: options.model } } : {}),
    prompt: !ai
      ? { status: 'not-applicable' }
      : options.promptRef
        ? { status: 'recorded', ref: options.promptRef }
        : { status: 'unavailable' },
    output: { kind: 'audio', path: options.path, sha256: options.sha256 },
    inputs,
    lineage: needsRights && options.rights === undefined ? 'unresolved' : 'complete',
    ...(options.rights === undefined ? {} : { rights_evidence: options.rights }),
  };
  const parsed = assetProvenanceReceiptSchema.safeParse(candidate);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    throw new UsageError(`audio receipt is invalid at ${issue.path.join('.') || '(root)'}: ${issue.message}`, FIX);
  }
  return parsed.data;
}

/** A broker voice line supplies provider, model, an opaque line ref and the voice identity as rights evidence. */
async function fromVoiceRecord(cwd: string, file: string): Promise<Partial<AudioReceiptOptions>> {
  let record: VoiceRecord;
  try {
    record = JSON.parse(await readFile(resolve(cwd, file), 'utf8')) as VoiceRecord;
  } catch {
    throw new UsageError(
      `cannot read voice record ${file}`,
      'pass the <id>.json request-mock.py wrote beside the line',
    );
  }
  if (record.kind !== 'voice' || typeof record.id !== 'string' || typeof record.voice_model !== 'string') {
    throw new UsageError(
      `${file} is not a voice line record`,
      'pass the <id>.json request-mock.py wrote beside the line',
    );
  }
  return {
    producer: 'gm-voiceover',
    provider: 'elevenlabs',
    model: record.voice_model,
    promptRef: `voice-line:${record.id}`,
    ...(typeof record.voice_id === 'string' && record.voice_id !== ''
      ? { rights: `elevenlabs-voice:${record.voice_id}` }
      : {}),
  };
}

/* The receipt names the file as the lock will, which on an overlay fork is from the repository root. */
async function audioFile(cwd: string, input: string): Promise<{ path: string; sha256: string }> {
  const { files, from } = assetFolders(cwd);
  const root = resolve(files);
  const absolute = resolve(from, input);
  const path = relative(root, absolute).replaceAll(sep, '/');
  if (!(MIME[extname(path).toLowerCase()] ?? '').startsWith('audio/')) {
    throw new UsageError(`${path} is not an audio file`, 'export the final WAV, OGG, MP3 or M4A first');
  }
  if (!(await lstat(absolute).catch(() => null))?.isFile()) {
    throw new UsageError(`${path} is not a regular file`, 'write the receipt from the final bytes');
  }
  return {
    path,
    sha256: createHash('sha256')
      .update(await readFile(absolute))
      .digest('hex'),
  };
}

function text(flags: Record<string, unknown>, name: string): Record<string, string> {
  return typeof flags[name] === 'string' ? { [name === 'prompt-ref' ? 'promptRef' : name]: flags[name] } : {};
}

async function run(ctx: GmContext, args: string[], flags: Record<string, unknown>): Promise<number> {
  if (args.length !== 1) throw new UsageError('audio-receipt needs exactly one audio path', FIX);
  const voice = typeof flags['voice-record'] === 'string' ? await fromVoiceRecord(ctx.cwd, flags['voice-record']) : {};
  const origin = (flags.origin ?? (flags['voice-record'] ? 'generated' : undefined)) as string | undefined;
  if (origin === undefined || !(origin in ORIGINS)) {
    throw new UsageError(`--origin must be one of ${Object.keys(ORIGINS).join(', ')}`, FIX);
  }
  const receipt = audioReceipt({
    ...voice,
    ...(await audioFile(ctx.cwd, args[0]!)),
    origin: origin as Origin,
    from: repeated(flags.from),
    ...['producer', 'provider', 'model', 'prompt-ref', 'script', 'revision', 'rights'].reduce(
      (picked, name) => ({ ...picked, ...text(flags, name) }),
      {},
    ),
  });
  const json = `${JSON.stringify(receipt, null, 2)}\n`;
  if (typeof flags.out === 'string') await writeFile(resolve(ctx.cwd, flags.out), json);
  else ctx.out(json.trimEnd());
  if (receipt.lineage === 'unresolved') {
    ctx.err('no --rights evidence for this voice or recording: it registers as unresolved, draft use only');
  }
  return EXIT.ok;
}

export const command: GmCommand = {
  name: 'assets audio-receipt',
  summary: 'write the provenance receipt for a voice line, generated, recorded or hand-built audio file',
  usage:
    '<path> --origin generated|synthesis|recorded|imported|assembled [--voice-record <id.json>] [--provider <name>] [--model <id>] [--prompt-ref <scheme:id>] [--script <file> --revision <sha>] [--rights <scheme:id>] [--from <id>=<pin>[=<member>]...] [--out <file>]',
  example:
    'assets audio-receipt audio/voice/nice-one.wav --voice-record voice/nice-one.json --out nice-one.receipt.json',
  flags: {
    origin: { type: 'string', help: 'how the bytes were made (default generated with --voice-record)' },
    'voice-record': { type: 'string', help: 'the record request-mock.py wrote beside a broker voice line' },
    producer: { type: 'string', help: 'producing skill (default gm-audio; gm-voiceover with --voice-record)' },
    provider: { type: 'string', help: 'model provider of a generated file' },
    model: { type: 'string', help: 'model id of a generated file' },
    'prompt-ref': { type: 'string', help: 'opaque <scheme>:<id> receipt of the script or prompt, never its text' },
    script: { type: 'string', help: 'committed script that rendered a synthesis file' },
    revision: { type: 'string', help: 'commit of that script' },
    rights: { type: 'string', help: 'opaque <scheme>:<id> voice, performer or model-terms evidence' },
    from: { type: 'string', multiple: true, help: 'contributing sample: <id>=<pin>[=<card member path>]' },
    out: { type: 'string', help: 'write the receipt here (default: print it)' },
  },
  run,
};
