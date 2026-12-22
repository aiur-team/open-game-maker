import type { DesignDoc, EditorCommand, Patch, Transaction } from '@ogm/contracts/browser';
import { canonical } from '@ogm/design-log/browser';
import type { StoreApi } from 'zustand/vanilla';

import { ApiError } from '../../lib/api/client';
import { withDeadline } from '../../lib/api/deadline';
import { holdToast, pushToast } from '../../lib/notify/slice';
import type { DesignSnapshot, TransactionPostResult } from './api';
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
const ALL_OVER = [403, 404];
const SIGNED_OUT = 401;

const NOT_SAVED_YET = 'Not saved yet';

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
  endEditing(holder?: string): Promise<void>;
};

/**
 * The edits made while the server gives no answer. They stay on the screen, wait in line and are sent one after the
 * other once it answers again. Nothing counts as saved before the server, or its log, has said so.
 */
export class UnsentEdits {
  private line: UnsentEdit[] = [];
  /** The saved design, which the first edit in line was made on. */
  private saved: DesignDoc | undefined;
  /** Somebody else has changed the saved design. */
  private behind = false;
  /** The newest revision of the saved design that this page has heard of. */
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

  add(edit: UnsentEdit, saved: DesignDoc, behind = false): void {
    if (this.line.length === 0) this.saved = saved;
    this.line.push(edit);
    if (behind) this.behind = true;
    this.session.store.setState({ saved: 'retrying' });
    this.keep();
    if (!this.sending) void this.send();
  }

  /** Editing has ended. The edits in line wait in the browser for the next time, or else are lost with it. */
  drop(): void {
    if (this.line.length > 0) {
      const { logged } = this.line[0]!;
      if (logged !== undefined) this.confirm(logged);
      this.keep();
      if (this.line.splice(0).length > 0) pushToast(this.isKept ? NOT_SAVED_YET : 'Not saved');
      // A game that starts now must not show what is lost.
      if (!this.isKept) {
        this.session.store.setState({ doc: this.saved!, saved: 'saved' });
        this.session.show(undefined, true);
      }
    }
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

  private keep(): void {
    const { headRev: rev, buildId } = this.session.store.getState();
    const edits = this.line.filter(({ logged }) => logged === undefined).map(withUndoCommands);
    this.isKept = this.session.options.keep?.({ rev, buildId, edits }) ?? false;
  }

  /** The saved design, read again if somebody else has saved while it was read. */
  async newest(): Promise<DesignSnapshot> {
    const { getSnapshot } = this.session.options.api;
    let snapshot = await getSnapshot();
    for (let again = 0; again < 5 && snapshot.rev < this.heard; again += 1) snapshot = await getSnapshot();
    return snapshot;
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
    if (result.kind === 'failure' && result.status === SIGNED_OUT) return this.signedOut();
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
    const { headRev, buildId } = store.getState();
    this.behind = false;
    try {
      const log = getTransactions ? await withDeadline(undefined, (signal) => getTransactions(headRev, signal)) : [];
      const isSaved = log.some((transaction) => this.isFirst(transaction));
      if (isSaved) this.confirm(headRev + 1);
      if (isSaved && log.length === 1) return true;
      const snapshot = await withDeadline(undefined, (signal) => getSnapshot(signal));
      if (!this.open) return true;
      if (snapshot.rev < store.getState().headRev) throw new Error('This is an older design');
      store.setState({ headRev: snapshot.rev, buildId: snapshot.buildId });
      this.remake(snapshot.doc, [], snapshot.buildId === buildId ? 'changed' : 'rebuilt');
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.status === SIGNED_OUT) return this.signedOut();
      if (error instanceof ApiError && ALL_OVER.includes(error.status)) return this.refuse(this.line.length);
      this.behind = true;
      return false;
    }
  }

  /** Whether this change in the saved design is the first edit in line. Only this session has its lease token. */
  private isFirst({ rev, leaseToken, patches }: Transaction): boolean {
    const first = this.line[0];
    return (
      first !== undefined &&
      rev === this.session.store.getState().headRev + 1 &&
      leaseToken === this.session.options.leaseToken &&
      samePatches(patches, first.intent.patches)
    );
  }

  private confirm(rev: number, inverseCommands?: EditorCommand[]): true {
    const { intent, step } = this.line.shift()!;
    this.saved = intent.doc;
    this.session.store.setState({ headRev: rev });
    if (step && inverseCommands) step.inverseCommands = inverseCommands;
    else if (step && intent.commands.some(({ op }) => op !== 'invoke')) this.session.cannotUndo(step);
    this.keep();
    if (this.line.length === 0) this.session.show(intent);
    return true;
  }

  /** The edits go on when the same account is back. */
  private async signedOut(): Promise<true> {
    await this.session.endEditing();
    return true;
  }

  private refuse(count: number): true {
    this.remake(this.saved!, this.line.splice(0, count));
    return true;
  }

  /** Makes the edits in line again on this design. Those that no longer fit leave the screen with the refused ones. */
  private remake(design: DesignDoc, refused: UnsentEdit[], since?: 'changed' | 'rebuilt'): void {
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

export const samePatches = (left: readonly Patch[], right: readonly Patch[]) => canonical(left) === canonical(right);
