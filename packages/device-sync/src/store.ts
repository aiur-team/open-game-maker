import type { SaveRecord, ScoreRecord } from '@ogm/contracts/scores';

import { bests, top, type BoardOptions } from './boards.js';
import { b64uEncode, utf8Encode } from './bytes.js';
import { readCursor } from './cursor.js';
import { chainHash } from './hash.js';
import { createDeviceIdentity, type DeviceIdentity } from './identity.js';
import { canonicalize } from './jcs.js';
import { readJsonl } from './jsonl.js';
import { devicePath, type DevicePlatform } from './platform.js';
import { addProfile, loadProfiles, type DeviceProfile } from './profiles.js';
import { SeqAllocator } from './seq.js';
import { signRecord, verifyRecord, type Signer } from './sign.js';

type Scope = { gameId: string; profileId: string; build: string; release?: string };
export type AppendScoreInput = Scope & Pick<ScoreRecord, 'board' | 'value' | 'run'> & { player?: string };
export type WriteSaveInput = Scope &
  Pick<SaveRecord, 'slot' | 'reason' | 'baseRevision' | 'saveSchemaVersion' | 'data'>;
export type LocalRecord = SaveRecord | ScoreRecord;

const assetPathSegment = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const reserved = new Set(['device.json', 'device.key', 'credential.json', 'profiles.json', 'remote.json', 'seq']);
const slots: SaveRecord['slot'][] = ['auto', '1', '2', '3'];

export function usablePathSegment(value: string): boolean {
  return assetPathSegment.test(value) && !value.endsWith('.') && !reserved.has(value.toLowerCase());
}

function checkedGame(gameId: string): string {
  if (!usablePathSegment(gameId)) throw new TypeError('Invalid device game path');
  return gameId;
}

function nonnegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export class SaveTooLarge extends RangeError {
  constructor(
    readonly bytes: number,
    readonly max: number,
  ) {
    super(`Save payload exceeds its byte cap (${bytes} > ${max})`);
  }
}

export class DeviceStore {
  private constructor(
    readonly platform: DevicePlatform,
    readonly identity: DeviceIdentity,
    private readonly sequence: SeqAllocator,
  ) {}

  static open(platform: DevicePlatform, signer?: Signer, runtime?: string): DeviceStore {
    const identity = createDeviceIdentity(platform, runtime);
    if (signer && b64uEncode(signer.publicKey) !== identity.publicKey)
      throw new Error('Signer does not match device identity');
    loadProfiles(platform);
    return new DeviceStore(platform, { ...identity, signer: signer ?? identity.signer }, SeqAllocator.open(platform));
  }

  profiles(): DeviceProfile[] {
    return loadProfiles(this.platform);
  }

  addProfile(name: string, color?: string): DeviceProfile {
    return addProfile(this.platform, name, color);
  }

  appendScore(input: AppendScoreInput): ScoreRecord {
    if (!/^[a-z][a-z0-9_-]{0,63}$/.test(input.board) || !nonnegative(input.value)) {
      throw new TypeError('Invalid device score');
    }
    const profile = this.profile(input.profileId);
    const player = input.player?.trim() || profile.name;
    if (player.length > 24) throw new TypeError('Invalid score player name');

    const directory = this.gameDirectory(input.gameId);
    const path = devicePath(directory, 'scores.jsonl');
    const log = this.scoreLog(input.gameId);
    const last = log.records[log.records.length - 1];
    const score = signRecord(
      {
        ...this.baseRecord(input),
        type: 'score' as const,
        board: input.board,
        value: input.value,
        player,
        ...(input.run ? { run: input.run } : {}),
        prev: last ? chainHash(last) : '',
      },
      this.identity.signer,
    );
    const fs = this.platform.fs;
    fs.mkdirp(directory);
    if (log.tornTail) fs.writeAtomic(path, log.text.slice(0, log.committedLength));
    fs.appendText(path, `${canonicalize(score)}\n`);
    return score;
  }

  writeSave(input: WriteSaveInput, maxBytes = 65_536): SaveRecord {
    this.profile(input.profileId);
    if (!nonnegative(input.baseRevision) || !nonnegative(input.saveSchemaVersion) || !nonnegative(maxBytes)) {
      throw new TypeError('Invalid device save revision or capacity');
    }
    const bytes = utf8Encode(canonicalize(input.data)).length;
    if (bytes > maxBytes) throw new SaveTooLarge(bytes, maxBytes);

    const path = this.savePath(input.gameId, input.profileId, input.slot);
    const record = signRecord(
      {
        ...this.baseRecord(input),
        type: 'save' as const,
        slot: input.slot,
        reason: input.reason,
        baseRevision: input.baseRevision,
        saveSchemaVersion: input.saveSchemaVersion,
        data: input.data,
      },
      this.identity.signer,
    );

    const fs = this.platform.fs;
    fs.mkdirp(devicePath(this.gameDirectory(input.gameId), 'saves', input.profileId));
    const previous = this.parseSave(fs.readText(path), input.gameId, input.profileId, input.slot);
    fs.writeAtomic(path, canonicalize(record), { backup: previous !== null });
    return record;
  }

  readSave(gameId: string, profileId: string, slot: SaveRecord['slot']): SaveRecord | null {
    const path = this.savePath(gameId, profileId, slot);
    return (
      this.parseSave(this.platform.fs.readText(path), gameId, profileId, slot) ??
      this.parseSave(this.platform.fs.readText(`${path}.bak`), gameId, profileId, slot)
    );
  }

  remoteSaveHead(gameId: string, profileId: string, slot: SaveRecord['slot']): number {
    const head = readCursor(this.platform).saves.find(
      (save) => save?.gameId === gameId && save.profileId === profileId && save.slotId === slot,
    )?.headRevision;
    return nonnegative(head) ? head : 0;
  }

  scores(gameId: string): ScoreRecord[] {
    return this.scoreLog(gameId).records;
  }

  bests(gameId: string, board: string, order: BoardOptions['order'], profileId?: string): number | null {
    return bests(this, gameId, board, order, profileId);
  }

  top(gameId: string, board: string, options: BoardOptions) {
    return top(this, gameId, board, options);
  }

  gameIds(): string[] {
    return this.platform.fs.list(devicePath(this.platform.root, 'data')).filter(usablePathSegment).sort();
  }

  recordsAfter(fromSeq: number): LocalRecord[] {
    if (!nonnegative(fromSeq)) throw new TypeError('Invalid device sequence cursor');
    const records: LocalRecord[] = [];
    for (const game of this.gameIds()) {
      for (const score of this.scores(game)) if (score.seq > fromSeq) records.push(score);
      const saves = devicePath(this.gameDirectory(game), 'saves');
      for (const profile of this.platform.fs.list(saves)) {
        if (!usablePathSegment(profile)) continue;
        for (const slot of slots) {
          const save = this.readSave(game, profile, slot);
          if (save && save.seq > fromSeq) records.push(save);
        }
      }
    }
    return records.sort((left, right) => left.seq - right.seq);
  }

  private profile(id: string): DeviceProfile {
    const profile = this.profiles().find(({ profileId }) => profileId === id);
    if (!profile) throw new TypeError('Unknown device profile');
    return profile;
  }

  private baseRecord(input: Scope): Omit<LocalRecord, 'type'> {
    if (
      !input.build ||
      input.build.length > 200 ||
      (input.release !== undefined && (!input.release || input.release.length > 200))
    ) {
      throw new TypeError('Invalid device game version');
    }
    const device = this.identity.deviceId;
    const seq = this.sequence.allocate();
    return {
      v: 1,
      id: `${device}:${seq}`,
      device,
      seq,
      game: input.gameId,
      ...(input.release === undefined ? {} : { release: input.release }),
      build: input.build,
      profile: input.profileId,
      at: this.platform.now().toISOString(),
      clock: this.platform.clockTrusted() ? 'trusted' : 'untrusted',
    };
  }

  private gameDirectory(gameId: string): string {
    return devicePath(this.platform.root, 'data', checkedGame(gameId));
  }

  private savePath(gameId: string, profileId: string, slot: SaveRecord['slot']): string {
    if (!usablePathSegment(profileId) || !slots.includes(slot)) throw new TypeError('Invalid device save slot');
    return devicePath(this.gameDirectory(gameId), 'saves', profileId, `${slot}.json`);
  }

  private scoreLog(gameId: string) {
    const text = this.platform.fs.readText(devicePath(this.gameDirectory(gameId), 'scores.jsonl')) ?? '';
    const log = readJsonl(text);
    const records = log.records.map((value) => {
      const score = value as ScoreRecord | null;
      if (
        score?.type !== 'score' ||
        score.v !== 1 ||
        score.game !== gameId ||
        score.device !== this.identity.deviceId ||
        !nonnegative(score.seq) ||
        typeof score.board !== 'string' ||
        !Number.isSafeInteger(score.value) ||
        typeof score.player !== 'string' ||
        typeof score.profile !== 'string'
      ) {
        throw new Error('Invalid committed score record');
      }
      return score;
    });
    return { ...log, text, records };
  }

  private parseSave(text: string | null, game: string, profile: string, slot: SaveRecord['slot']): SaveRecord | null {
    if (text === null) return null;
    try {
      const save = JSON.parse(text) as SaveRecord | null;
      if (
        save?.type === 'save' &&
        save.v === 1 &&
        save.game === game &&
        save.profile === profile &&
        save.slot === slot &&
        save.device === this.identity.deviceId &&
        nonnegative(save.seq) &&
        verifyRecord(save, this.identity.signer.publicKey)
      )
        return save;
    } catch {
      return null;
    }
    return null;
  }
}
