import type { DesignDoc, EditorCommand, Patch, Transaction } from '@ogm/contracts/browser';
import { canonical } from '@ogm/design-log/browser';
import type { StoreApi } from 'zustand/vanilla';

import { ApiError } from '../../lib/api/client';
import { withDeadline } from '../../lib/api/deadline';
import { askToast, holdToast, pushToast } from '../../lib/notify/slice';
import type { DesignSnapshot, TransactionBody, TransactionPostResult } from './api';
import { replayChecked } from './asset-selection';
import type { EditorSessionOptions, EditorSessionState } from './session';
import { inverseIntent } from './session-history';
import type { EditorIntent } from './transactions';

/** An answer that takes longer no longer holds up the next edit. The request goes on, and nothing is sent again yet. */
const PATIENCE_MS = 2_000;
const FIRST_PAUSE_MS = 500;
/** Also after a long gap an edit is saved soon after the server is back. */
const LONGEST_PAUSE_MS = 5_000;
/** A server that fails on the same edit this often refuses it. The edits behind it must not wait for ever. */
const ERRORS_TO_REFUSE = 8;
/** Signed out, not allowed any more, or the game or the branch is gone. */
const ALL_OVER = [401, 403, 404];
const ASSET_POST_MS = 120_000;

const NOT_SAVED_YET = 'Not saved yet';
export const MOVED_AWAY = 'Editing moved to another window, so this one can no longer save.';
export const CANNOT_SAVE = 'This window can no longer save.';
export const LAST_LOST = 'Your last change here was not saved.';

/** An edit that the screen shows and the server has not confirmed. */
export type UnsentEdit = {
  intent: EditorIntent;
  /** Its step in Undo's line. The server's answer completes it. */
  step?: EditorIntent;
  /** The step this edit takes back. */
  undoes?: EditorIntent;
  /** The answer to a post that is already on its way. */
  answer?: Promise<TransactionPostResult>;
  /** Its revision in the saved design: it is saved, although no answer came. */
  logged?: number;
  errors?: number;
  renewed?: boolean;
};

type Session = {
  store: StoreApi<EditorSessionState>;
  options: Pick<EditorSessionOptions, 'api' | 'leaseToken' | 'retryDelayMs' | 'keep'>;
  isActive(): boolean;
  /**
   * Every try names the revision the edit was made on, the newest one if none is given. Only one change can follow a
   * revision, so the server saves an edit once at most, and gives a second try the answer of the first.
   */
  post(intent: EditorIntent, baseRev?: number): Promise<TransactionPostResult>;
  sleep(milliseconds: number): Promise<void>;
  /** Brings the running game to the design on the screen, which `last` made, or `isBack` after a refusal. */
  show(last?: EditorIntent, isBack?: boolean): void;
  /** Nobody can say how to undo this step, so it leaves Undo's line with those before it. */
  cannotUndo(step: EditorIntent): void;
  /** These edits have left the screen. */
  refused(edits: readonly UnsentEdit[]): void;
  endEditing(holder: string): Promise<void>;
};

/**
 * The edits made while the server gives no answer. They stay on the screen, wait in line and are sent one after the
 * other once it answers again. Nothing counts as saved before the server, or its log, has said so.
 */
export class UnsentEdits {
  private line: UnsentEdit[] = [];
  /** The saved design, which the first edit in line was made on. */
  private saved: DesignDoc | undefined;
  /** The revision of `saved`: what somebody else has saved after it is not on the screen. */
  private rev = 0;
  /** Somebody else has changed the saved design. */
  private behind = false;
  private toldEnded = false;
  /** The last revision that the stream has brought. */
  private heard = 0;
  private sending = false;
  /** The browser has the edits in line too, for the case that this page ends. */
  isKept = false;
  /** Tries without an answer since the last one. */
  private misses = 0;
  private listeners: ((isSettled: boolean) => void)[] = [];
  private wake: () => void = () => undefined;
  private letGo: () => void = () => undefined;

  constructor(private readonly session: Session) {}

  /** A new edit goes in line behind the others. */
  get waiting(): boolean {
    return this.sending;
  }

  /** True once nothing waits any more, false as soon as the server gives no answer. */
  settled(): Promise<boolean> {
    if (!this.sending || this.misses > 0) return Promise.resolve(!this.sending);
    return new Promise((resolve) => this.listeners.push(resolve));
  }

  add(edit: UnsentEdit, saved: DesignDoc, madeOn: number): void {
    if (this.line.length === 0) {
      this.saved = saved;
      this.rev = madeOn;
    }
    this.line.push(edit);
    if (madeOn < this.session.store.getState().headRev) this.behind = true;
    this.session.store.setState({ saved: 'retrying' });
    this.keep();
    if (!this.sending) void this.send();
  }

  /**
   * The editor closes: the edits in line wait in the browser for the next time, or else are lost with it, as is one that
   * did not get this far (`isLost`). Once editing has ended (`isEnded`: taken over), nothing is sent afterwards.
   */
  /** `ended`: editing ended here, taken over by the named holder when it is a string. */
  drop(isLost = false, ended: boolean | string = false): void {
    const isEnded = ended !== false;
    const { length } = this.line;
    const { logged } = this.line[0] ?? {};
    if (logged !== undefined) this.confirm(logged);
    if (isEnded) this.forget();
    else if (this.line.length > 0) this.keep();
    if (this.line.splice(0).length > 0) {
      if (this.isKept) {
        /* The held notice says the same words, and would swallow this one. */
        this.letGo();
        pushToast(NOT_SAVED_YET);
      } else {
        /* A game that starts now must not show what is lost. */
        isLost = true;
        this.session.store.setState({ doc: this.saved!, saved: 'saved' });
        this.session.show(undefined, true);
      }
    }
    if (length > 0) this.session.store.setState({ saved: 'saved' });
    // A read-only editor that says so only briefly loses the next change silently, so this stays until Reload.
    if (isEnded && !this.toldEnded) {
      this.toldEnded = true;
      const said = typeof ended === 'string' ? MOVED_AWAY : CANNOT_SAVE;
      askToast(isLost ? `${said} ${LAST_LOST}` : said, [{ label: 'Reload', choose: () => location.reload() }]);
    } else if (isLost) pushToast('Not saved');
    this.behind = false;
    this.wake();
    this.letGo();
  }

  /** Takes a change of the saved design, unless nothing waits any more, though the last answer may still be on its way. */
  receive(transaction: Transaction): boolean {
    this.heard = transaction.rev;
    if (!this.sending || !this.open) return false;
    const isFirst = this.isFirst(transaction);
    if (isFirst) this.line[0]!.logged = transaction.rev;
    // The server's answer to a second try, that it has a newer design, was about this edit itself.
    this.behind = !isFirst;
    this.wake();
    return true;
  }

  /**
   * The saved design, read again if this page has heard of a newer one meanwhile. The stream brings nothing twice, so a
   * change that is missing here would stay missing.
   */
  async read(): Promise<DesignSnapshot> {
    const { store, options } = this.session;
    const get = () => withDeadline(undefined, (signal) => options.api.getSnapshot(signal));
    const isOld = ({ rev }: DesignSnapshot) => rev < Math.max(this.heard, store.getState().headRev);
    let snapshot = await get();
    for (let again = 0; again < 3 && isOld(snapshot); again += 1) snapshot = await get();
    return snapshot;
  }

  private keep(): void {
    const edits = this.line.filter(({ logged }) => logged === undefined).map(withUndoCommands);
    const { buildId } = this.session.store.getState();
    this.isKept = this.session.options.keep?.({ rev: this.rev, buildId, edits }) ?? false;
  }

  private forget(): void {
    this.session.options.keep?.({ rev: this.rev, buildId: '', edits: [] });
    this.isKept = false;
  }

  /** The saved design, once another tab has taken over: as soon as the server answers. */
  async newest(): Promise<DesignSnapshot | undefined> {
    for (this.misses = 0; this.session.isActive(); await this.pause()) {
      try {
        return await this.read();
      } catch (error) {
        if (isAllOver(error)) return undefined;
      }
      this.misses += 1;
    }
    return undefined;
  }

  private get open(): boolean {
    return this.session.isActive() && !this.session.store.getState().readOnly;
  }

  private async send(): Promise<void> {
    this.sending = true;
    this.letGo = sayNotSavedYet(() => this.isKept);
    this.misses = 0;
    while (this.open && (this.line.length > 0 || this.behind)) {
      const isSaved = this.line[0]?.logged !== undefined;
      const answered = await (this.behind && !isSaved ? this.catchUp() : this.sendFirst()).catch(() => false);
      this.misses = answered ? 0 : this.misses + 1;
      if (this.misses > 0 && this.open) {
        this.tell(false);
        await this.pause();
      }
    }
    this.sending = false;
    this.letGo();
    if (this.open) this.session.store.setState({ saved: 'saved' });
    else this.drop();
    this.tell(this.open);
  }

  private tell(isSettled: boolean): void {
    for (const listener of this.listeners.splice(0)) listener(isSettled);
  }

  private pause(): Promise<void> {
    const wait = Math.min(FIRST_PAUSE_MS * 2 ** (this.misses - 1), LONGEST_PAUSE_MS);
    const woken = new Promise<void>((resolve) => (this.wake = resolve));
    return Promise.race([this.session.sleep(this.session.options.retryDelayMs ?? wait), woken]);
  }

  /** False when the server gave no answer. */
  private async sendFirst(): Promise<boolean> {
    const first = this.line[0]!;
    const madeOn = first.logged === undefined ? undefined : first.logged - 1;
    const result = await (first.answer ?? this.session.post(withUndoCommands(first), madeOn));
    first.answer = undefined;
    if (this.line[0] !== first) return true;
    if (result.ok) return this.confirm(result.rev, result.inverseCommands);
    const isError = result.kind === 'failure' && result.status === 500;
    // It is saved. Only the server's answer says how to undo it, so it is asked for again.
    if (first.logged !== undefined) return (isError || !isUnanswered(result)) && this.confirm(first.logged);
    if (isUnanswered(result)) {
      first.renewed = false;
      first.errors = (first.errors ?? 0) + (isError ? 1 : 0);
      return first.errors >= ERRORS_TO_REFUSE && this.failed(first);
    }
    if (result.kind === 'lease-lost') return this.renewLease(first, result.holder);
    if (result.kind === 'conflict' && result.headRev > this.session.store.getState().headRev) {
      this.behind = true;
      return false;
    }
    // A conflict with nothing newer means that the branch is closed.
    const allOver = result.kind === 'conflict' || (result.kind === 'failure' && ALL_OVER.includes(result.status));
    return this.refuse(allOver ? this.line.length : 1);
  }

  /** The edit is refused, unless the server cannot write anything or read the design either, as with a full disk. */
  private async failed(first: UnsentEdit): Promise<boolean> {
    first.errors = 0;
    const { renewLease, getSnapshot } = this.session.options.api;
    const lease = await renewLease?.();
    await withDeadline(undefined, (signal) => getSnapshot(signal));
    if (this.line[0] !== first) return true;
    return (!lease || lease.ok) && this.refuse(1);
  }

  private async renewLease(first: UnsentEdit, holder: string): Promise<boolean> {
    const lease = first.renewed ? undefined : await this.session.options.api.renewLease?.();
    if (this.line[0] !== first) return true;
    if (lease?.ok) return (first.renewed = true);
    if (lease && lease.kind !== 'lease-lost') return false;
    await this.session.endEditing(holder);
    return true;
  }

  /** Makes the edits again on the newest saved design. The first may be in it already, if only its answer got lost. */
  private async catchUp(): Promise<boolean> {
    const { store, options } = this.session;
    const { getSnapshot, getTransactions } = options.api;
    const { buildId } = store.getState();
    this.behind = false;
    try {
      const after = this.rev;
      const log = getTransactions ? await withDeadline(undefined, (signal) => getTransactions(after, signal)) : [];
      const own = log.findIndex((transaction) => this.isFirst(transaction));
      if (own !== -1) this.confirm(log[own]!.rev);
      if (own !== -1 && log.length === 1) return true;
      const snapshot = await withDeadline(undefined, (signal) => getSnapshot(signal));
      if (!this.open) return true;
      if (snapshot.rev < store.getState().headRev) throw new Error('This is an older design');
      /* A change saved since the log was read is not in it, and must not be written over. */
      if (getTransactions && snapshot.rev > after + log.length) throw new Error('This is a newer design');
      store.setState({ headRev: snapshot.rev, buildId: snapshot.buildId });
      const theirs = log.filter((_, index) => index !== own).flatMap(({ patches }) => patches);
      this.remake(snapshot.doc, [], snapshot.buildId === buildId ? 'changed' : 'rebuilt', theirs);
      return true;
    } catch (error) {
      if (isAllOver(error)) return this.refuse(this.line.length);
      this.behind = true;
      return false;
    }
  }

  /** Whether this change in the saved design is the first edit in line. Only this session has its lease token. */
  private isFirst({ rev, leaseToken, patches }: Transaction): boolean {
    const first = this.line[0];
    return (
      first !== undefined &&
      rev === this.rev + 1 &&
      leaseToken === this.session.options.leaseToken &&
      samePatches(patches, first.intent.patches)
    );
  }

  private confirm(rev: number, inverseCommands?: EditorCommand[]): true {
    const { intent, step } = this.line.shift()!;
    this.saved = intent.doc;
    this.rev = rev;
    this.session.store.setState({ headRev: rev });
    if (step && inverseCommands) step.inverseCommands = inverseCommands;
    else if (step && intent.commands.some(({ op }) => op !== 'invoke')) this.session.cannotUndo(step);
    this.keep();
    if (this.line.length === 0) this.session.show(intent);
    return true;
  }

  private refuse(count: number): true {
    this.remake(this.saved!, this.line.splice(0, count));
    return true;
  }

  /** Makes the edits in line again on this design. Those that no longer fit leave the screen with the refused ones. */
  private remake(
    design: DesignDoc,
    refused: UnsentEdit[],
    since?: 'changed' | 'rebuilt',
    theirs: readonly Patch[] = [],
  ): void {
    const { store } = this.session;
    const kept: UnsentEdit[] = [];
    const lost = [...refused];
    let doc = design;
    for (const edit of this.line) {
      const { undoes, step } = edit;
      if (undoes && lost.some((other) => other.step === undoes)) continue;
      try {
        // An Undo of something older must not take back what somebody else has done since.
        if (since && undoes && !kept.some((other) => other.step === undoes)) throw new Error('The design changed');
        if (since === 'rebuilt' && edit.intent.baseValues) throw new Error('The build changed');
        if (writesOver(edit.intent.patches, theirs)) throw new Error('Somebody else has changed this');
        edit.intent = undoes ? inverseIntent(undoes, doc) : replayChecked(edit.intent, doc);
        // A post made on the design before can no longer be saved.
        edit.answer = undefined;
        if (step) Object.assign(step, edit.intent, { strictBuildId: store.getState().buildId });
        doc = edit.intent.doc;
        kept.push(edit);
      } catch {
        lost.push(edit);
      }
    }
    this.line = kept;
    this.saved = design;
    this.rev = store.getState().headRev;
    store.setState({ doc });
    this.keep();
    if (lost.length > 0) this.session.refused(lost);
    this.session.show(kept.at(-1)?.intent, !since);
  }
}

/** Says so until the result is called. The browser asks before the edits would go with the page. */
function sayNotSavedYet(isKept: () => boolean): () => void {
  const letGo = holdToast(NOT_SAVED_YET);
  const ask = (event: BeforeUnloadEvent) => {
    if (!isKept()) event.preventDefault();
  };
  window.addEventListener('beforeunload', ask);
  return () => {
    letGo();
    window.removeEventListener('beforeunload', ask);
  };
}

/** The server knows how to undo a step once it has saved it, so an Undo made in the gap learns it late. */
function withUndoCommands({ intent, undoes }: UnsentEdit): EditorIntent {
  return undoes ? { ...intent, commands: undoes.inverseCommands ?? [] } : intent;
}

const isAllOver = (error: unknown) => error instanceof ApiError && ALL_OVER.includes(error.status);

const isAway = (status: number) => status >= 500 || status === 408 || status === 429;

/** The edit was not refused: nobody answered, or only something in front of the server did. */
export function isUnanswered(result: TransactionPostResult): boolean {
  return !result.ok && (result.kind === 'retryable' || (result.kind === 'failure' && isAway(result.status)));
}

export function answerOf(post: Promise<TransactionPostResult>): Promise<TransactionPostResult> {
  return post.catch((error: unknown) => ({
    ok: false,
    kind: 'retryable',
    message: error instanceof Error ? error.message : 'network error',
  }));
}

/** The server copies a picked asset into the game before it saves the edit. */
export const postAsset = (api: EditorSessionOptions['api'], body: TransactionBody) =>
  withDeadline(undefined, (signal) => api.postTransaction(body, signal), ASSET_POST_MS);

/** The answer, or nothing when it takes long. */
export async function soon<Answer>(answer: Promise<Answer>): Promise<Answer | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), PATIENCE_MS);
  });
  try {
    return await Promise.race([answer, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Whether these would replace something that `theirs` has changed to something else. */
export const writesOver = (own: readonly Patch[], theirs: readonly Patch[]) =>
  own.some((mine) =>
    theirs.some(
      (other) =>
        canonical(mine) !== canonical(other) &&
        mine.path.slice(0, other.path.length).every((part, index) => String(part) === String(other.path[index])),
    ),
  );

export const samePatches = (left: readonly Patch[], right: readonly Patch[]) => canonical(left) === canonical(right);
