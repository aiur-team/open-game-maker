import type { DesignDoc, EditorCommand, Patch, Transaction } from '@ogm/contracts/browser';
import { apply, canonical } from '@ogm/design-log/browser';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { ApiError } from '../../lib/api/client';
import { withDeadline } from '../../lib/api/deadline';
import { pushToast } from '../../lib/notify/slice';
import { replayChecked, selectsCatalogueAsset } from './asset-selection';
import type { DesignRefused } from './frame-designs';
import type { KeptEdits, LeftEdits } from './kept-edits';
import { previewInstanceReset } from './preview-instance-reset';
import { takeBackRefused } from './refused-edits';
import { inverseIntent, isLocal, rewound, withCreated, type HistoryEntry, type LocalChange } from './session-history';
import { lines, moved, playOf, withoutLost, withStep, type EditSteps, type HistoryMode } from './session-steps';
import { intentSfx, type EditorSfx } from './sfx';
import { answerOf, isUnanswered, postAsset, samePatches, soon, UnsentEdits, type UnsentEdit } from './unsent-edits';
import type { DesignSnapshot, InstanceResetRequest, LeaseResult, TransactionBody, TransactionPostResult } from './api';
import { buildAfter, coalesceIntents, madeOn, toTransactionBody, type EditorIntent } from './transactions';

/** While `retrying`, the server gives no answer. The edits on the screen wait and are sent when it is back. */
export type SavedState = 'saved' | 'saving' | 'retrying' | 'not-saved' | 'read-only';

export type EditorSessionState = EditSteps & {
  doc: DesignDoc;
  headRev: number;
  buildId: string;
  saved: SavedState;
  readOnly: boolean;
  /** What its saves are made with. Nobody else's save can go between them. */
  lease?: { sessionId: string; token: number };
  /** Changes when a rejected asset edit is replaced with the saved design. */
  assetRecoveryGeneration: number;
  ephemeral: boolean;
  previewBaseline?: DesignDoc;
  canUndo: boolean;
  canRedo: boolean;
  selection: string[];
  tool: string;
  error?: string;
  submit(intent: EditorIntent): Promise<void>;
  commitStroke(intents: readonly EditorIntent[], label: string): Promise<void>;
  /** One edit made on the design as it is when the saves before it are done, or none. */
  edit?(make: (doc: DesignDoc) => EditorIntent | undefined): Promise<void>;
  resetInstances(input: Omit<InstanceResetRequest, 'baseRev' | 'leaseToken' | 'sessionId'>): Promise<void>;
  undo(): Promise<void>;
  redo(): Promise<void>;
  /** Put a change that is not saved with the design in line for Undo, after the changes still being saved. */
  record?(change: LocalChange): Promise<void>;
  /** What the recorded changes were made to went back to `state` by itself: later ones leave the line. */
  rewind?(state: unknown): Promise<void>;
  receive(transaction: Transaction): void;
  loseLease(holder?: string): Promise<void>;
  /** Goes on with the edits that an earlier session left on this device. */
  resume(left: LeftEdits): void;
  /** The editor closes. The result comes with the answer to the last save, which still needs the lease. */
  leave(): Promise<unknown>;
  setSelection(ids: readonly string[]): void;
  setTool(tool: string): void;
};

type SessionApi = {
  postTransaction(body: TransactionBody, signal?: AbortSignal): Promise<TransactionPostResult>;
  getSnapshot(signal?: AbortSignal): Promise<DesignSnapshot>;
  /** The changes saved after a revision. */
  getTransactions?(after: number, signal: AbortSignal): Promise<Transaction[]>;
  /** A gap may have let the lease lapse. It comes back unless somebody else has taken over. */
  renewLease?(): Promise<LeaseResult | undefined>;
  resetInstances?(
    input: InstanceResetRequest,
  ): Promise<{ transaction: Transaction; doc: DesignDoc; inverseCommands: EditorCommand[] }>;
};

export type EditorSessionOptions = {
  sessionId: string;
  leaseToken: number;
  snapshot: DesignSnapshot;
  ephemeral?: boolean;
  isActive?(): boolean;
  /** Keeps what waits for the server on this device. False when it cannot. */
  keep?(kept: KeptEdits): boolean;
  api: SessionApi;
  applyDesign?(doc: DesignDoc, patches: readonly Patch[], rev: number, refused?: DesignRefused): void;
  retryDelayMs?: number;
  /** Plays when the creator acts, before the write is queued, so the sound lands on the tap. */
  sound?(action: EditorSfx): void;
  sleep?(milliseconds: number): Promise<void>;
};

const REFUSED = 'Could not apply this change. Please try again.';
const ASSET_NOT_SAVED = 'Could not save this asset. Reload and try again.';

export function createEditorSession(options: EditorSessionOptions): StoreApi<EditorSessionState> {
  let history: HistoryEntry[] = [];
  let redoHistory: HistoryEntry[] = [];
  let pending: Pick<UnsentEdit, 'intent' | 'logged'> | undefined;
  let lastPost: Promise<TransactionPostResult> | undefined;
  let writeQueue = Promise.resolve();
  let queueGeneration = 0;
  let queued = 0;
  let hasLeft = false;
  const sleep =
    options.sleep ?? ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  const store = createStore<EditorSessionState>((set, get) => ({
    doc: options.snapshot.doc,
    headRev: options.snapshot.rev,
    buildId: options.snapshot.buildId,
    saved: options.ephemeral ? 'not-saved' : 'saved',
    readOnly: false,
    lease: options.ephemeral ? undefined : { sessionId: options.sessionId, token: options.leaseToken },
    assetRecoveryGeneration: 0,
    ephemeral: !!options.ephemeral,
    previewBaseline: options.ephemeral ? structuredClone(options.snapshot.doc) : undefined,
    canUndo: false,
    canRedo: false,
    selection: [],
    tool: 'select',
    submit: (intent) => change([intent], () => intent),
    commitStroke: (intents, label) => change(intents, () => coalesceIntents(intents, label)),
    edit: (make) => enqueue(async () => madeOn(get(), make, (intent) => persist(intent, { kind: 'normal' }))),
    resetInstances: (input) =>
      enqueue(async () => {
        const before = get();
        if (before.readOnly || before.saved === 'saving' || before.saved === 'retrying') return;
        if (options.ephemeral) {
          try {
            await persist(
              previewInstanceReset(
                before.doc,
                options.snapshot.doc,
                before.previewBaseline ?? options.snapshot.doc,
                input,
                history.filter((entry): entry is EditorIntent => !isLocal(entry)),
                before.buildId,
              ),
              { kind: 'normal' },
            );
          } catch (error) {
            set({ saved: 'not-saved', error: error instanceof Error ? error.message : 'Could not revert instances.' });
          }
          return;
        }
        if (before.saved !== 'saved' || !options.api.resetInstances) return;
        set({ saved: 'saving', error: undefined });
        try {
          const result = await options.api.resetInstances({
            ...input,
            baseRev: before.headRev,
            leaseToken: options.leaseToken,
            sessionId: options.sessionId,
          });
          const now = get();
          if (now.headRev !== before.headRev && now.headRev !== result.transaction.rev)
            throw new Error('The design changed. Review it and try again.');
          const { label, commands, patches, inverse } = result.transaction;
          const reset = { label, commands, patches, inverse, inverseCommands: result.inverseCommands, doc: result.doc };
          const intent: EditorIntent = { ...reset, strictBefore: before.doc, strictBuildId: before.buildId };
          set({ doc: result.doc, headRev: result.transaction.rev, saved: 'saved', error: undefined });
          recordSuccess(intent, { kind: 'normal' });
          options.applyDesign?.(result.doc, result.transaction.patches, result.transaction.rev, takeBack(intent, true));
        } catch (error) {
          if (error instanceof ApiError && error.status === 423) {
            await becomeReadOnly();
            return;
          }
          try {
            const snapshot = await unsent.read();
            forgetSteps();
            showSnapshot(snapshot, {
              saved: 'saved',
              error: error instanceof Error ? error.message : 'Could not revert instances.',
            });
          } catch {
            // Nothing has changed here. If only the answer got lost, the stream brings the change.
            set({ saved: 'saved', error: REFUSED });
            pushToast(REFUSED);
          }
        }
      }),
    undo: () => {
      if (get().canUndo && !get().readOnly) options.sound?.('undo');
      return enqueue(async () => {
        const entry = history.at(-1);
        if (entry === undefined || get().readOnly) return;
        if (isLocal(entry)) {
          if (entry.apply(entry.before)) recordSuccess(entry, { kind: 'undo', entry });
          return;
        }
        if (
          (entry.strictBuildId !== undefined && get().buildId !== entry.strictBuildId) ||
          canonical(get().doc) !== canonical(entry.doc)
        ) {
          forgetSteps();
          const saved = options.ephemeral ? 'not-saved' : unsent.waiting ? 'retrying' : 'saved';
          set({ saved, error: 'The design changed. Review it before undoing.' });
          return;
        }
        await persist(inverseIntent(entry, get().doc), { kind: 'undo', entry });
      });
    },
    redo: () => {
      if (get().canRedo && !get().readOnly) options.sound?.('undo');
      return enqueue(async () => {
        const entry = redoHistory.at(-1);
        if (entry === undefined || get().readOnly) return;
        if (isLocal(entry)) {
          if (entry.apply(entry.after)) recordSuccess(entry, { kind: 'redo', entry });
          return;
        }
        try {
          if (entry.strictBuildId !== undefined && get().buildId !== entry.strictBuildId)
            throw new Error('The build changed. Review it before redoing.');
          await persist(replayChecked(entry, get().doc), { kind: 'redo', entry });
        } catch (error) {
          if (!unsent.waiting && selectsCatalogueAsset(entry.commands, entry.patches, entry.beforeDoc, entry.doc)) {
            fenceAsset(ASSET_NOT_SAVED);
            return;
          }
          const saved = unsent.waiting ? 'retrying' : 'not-saved';
          set({ saved, error: error instanceof Error ? error.message : 'Could not redo.' });
        }
      });
    },
    record: (change) => enqueue(async () => void (get().readOnly || recordSuccess(change, { kind: 'normal' }))),
    rewind: (state) =>
      enqueue(async () => {
        ({ undo: history, redo: redoHistory } = rewound(state, history, redoHistory));
        set(withoutLost(get(), history, redoHistory));
      }),
    receive: (transaction) => {
      const state = get();
      if (transaction.rev <= state.headRev || unsent.receive(transaction)) return;
      if (transaction.rev !== state.headRev + 1) {
        set({ saved: 'not-saved', error: 'Design updates arrived out of order' });
        return;
      }
      if (pending !== undefined && samePatches(transaction.patches, pending.intent.patches)) {
        if (transaction.leaseToken === options.leaseToken) pending.logged = transaction.rev; // or it is another tab's
        set({ headRev: transaction.rev });
        return;
      }
      const doc = apply(state.doc, transaction.patches);
      set({ doc, headRev: transaction.rev, buildId: buildAfter(transaction, state.buildId) });
      options.applyDesign?.(doc, transaction.patches, transaction.rev);
    },
    loseLease: async (holder) => becomeReadOnly(holder),
    resume: ({ intents, isAnyLost, forget }) => {
      for (const intent of intents) goInLine(intent, { kind: 'normal' });
      forget();
      if (isAnyLost) refuse([]);
    },
    leave: async () => {
      // A game that starts now must not show what is lost.
      if (!unsent.isKept) unsent.drop();
      // What is queued is saved too, or joins the line, also the last step of a setting that closes with the editor.
      for (let last; last !== writeQueue;) await (last = writeQueue);
      hasLeft = true;
      unsent.drop();
      return lastPost;
    },
    setSelection: (ids) => set({ selection: [...ids] }),
    setTool: (tool) => set({ tool }),
  }));
  const takeBack = takeBackRefused({
    store,
    enqueue,
    lastStep: () => history.filter((step): step is EditorIntent => !isLocal(step)).at(-1),
    drop: async (step) => {
      await persist(inverseIntent(step, store.getState().doc), { kind: 'undo', entry: step });
      redoHistory = redoHistory.filter(isLocal);
      store.setState({ canRedo: redoHistory.length > 0 });
    },
  });

  const unsent = new UnsentEdits({
    store,
    options,
    isActive,
    post,
    sleep,
    show: (last, isBack) => {
      const { doc, headRev } = store.getState();
      const refused = last ? takeBack(last, true) : isBack ? () => undefined : undefined;
      options.applyDesign?.(doc, [], headRev, refused);
    },
    cannotUndo: (step) => {
      history = history.slice(history.indexOf(step as HistoryEntry) + 1);
      store.setState(lines(history, redoHistory));
    },
    refused: (edits) => {
      const stays = (step: HistoryEntry) => !edits.some((edit) => edit.step === step);
      // An Undo that was refused leaves a design that none of the steps fits.
      const none = edits.some((edit) => edit.undoes);
      history = none ? [] : history.filter(stays);
      redoHistory = none ? [] : redoHistory.filter(stays);
      store.setState({ ...withoutLost(store.getState(), history, redoHistory), error: REFUSED });
      pushToast(REFUSED);
    },
    endEditing: becomeReadOnly,
  });

  /** One edit that makes these changes. */
  function change(intents: readonly EditorIntent[], combine: () => EditorIntent): Promise<void> {
    const action = intentSfx({ commands: intents.flatMap(({ commands }) => commands) });
    const { play } = store.getState();
    if (action && !store.getState().readOnly) options.sound?.(action);
    return enqueue(async () => {
      const { readOnly, doc } = store.getState();
      if (readOnly) return;
      let intent: EditorIntent;
      try {
        intent = combine();
        if (intent.beforeDoc !== doc) intent = replayChecked(intent, doc);
      } catch {
        return refuse(intents);
      }
      await persist(intent, { kind: 'normal', play: play?.runs ? play.id : undefined });
    });
  }

  /** These changes no longer fit the design. */
  function refuse(intents: readonly EditorIntent[], fences = !unsent.waiting): void {
    if (
      fences &&
      intents.some((intent) => selectsCatalogueAsset(intent.commands, intent.patches, intent.beforeDoc, intent.doc))
    ) {
      fenceAsset(ASSET_NOT_SAVED);
      return;
    }
    const { doc, headRev } = store.getState();
    store.setState({ error: REFUSED });
    options.applyDesign?.(doc, [], headRev);
    pushToast(REFUSED);
  }

  function enqueue(work: () => Promise<void>): Promise<void> {
    const generation = queueGeneration;
    queued += 1;
    const run = async () => {
      queued -= 1;
      if (generation === queueGeneration && isActive()) await work();
    };
    const next = writeQueue.then(run, run);
    writeQueue = next.catch(() => undefined);
    return next;
  }

  function post(intent: EditorIntent, baseRev = store.getState().headRev, picksAsset = false) {
    const { leaseToken, sessionId, api } = options;
    const { buildId: baseBuildId } = store.getState();
    const body = toTransactionBody(intent, { baseRev, leaseToken, baseBuildId, sessionId });
    return (lastPost = answerOf(picksAsset ? postAsset(api, body) : api.postTransaction(body)));
  }

  /** The edit on its way to the server. This device has it too, but not a picked asset: only its answer can allow it. */
  function setPending(intent?: EditorIntent, isKept = true): void {
    pending = intent && { intent };
    const { headRev: rev, buildId } = store.getState();
    options.keep?.({ rev, buildId, edits: intent && isKept ? [intent] : [] });
  }

  /** The edit waits for the server. Undo and Redo go on as if it were saved. `saved` is the design it was made on. */
  function wait(
    intent: EditorIntent,
    mode: HistoryMode,
    saved: DesignDoc,
    sent?: Partial<UnsentEdit>,
    madeOn = store.getState().headRev,
  ) {
    // If the game refuses it, an Undo goes in line behind it, as for a saved edit.
    takeBack(intent, true);
    const step = recordSuccess(intent, mode);
    const undoes = mode.kind === 'undo' && !isLocal(mode.entry) ? mode.entry : undefined;
    unsent.add({ ...sent, intent, step, undoes }, saved, madeOn);
  }

  function goInLine(intent: EditorIntent, mode: HistoryMode): void {
    wait(intent, mode, store.getState().doc);
    applyOptimistic(intent, 'retrying');
  }

  async function persist(initialIntent: EditorIntent, mode: HistoryMode): Promise<void> {
    if (!isActive() || store.getState().readOnly) return;
    let intent = initialIntent;
    let beforeDoc = store.getState().doc;
    const picksAsset = () => selectsCatalogueAsset(intent.commands, intent.patches, beforeDoc, intent.doc);
    if (unsent.waiting && picksAsset()) {
      // Only the server can tell whether an asset can be used, so nothing in line may wait for one.
      const isSettled = await unsent.settled();
      if (!isActive() || store.getState().readOnly) return;
      if (!isSettled || store.getState().doc !== beforeDoc) return refuse([intent], false);
    }
    if (unsent.waiting) return goInLine(intent, mode);
    let conflictRetried = false;
    setPending(intent, !picksAsset());
    applyOptimistic(intent);

    for (;;) {
      if (!isActive() || store.getState().readOnly) return;
      const { headRev: baseRev, buildId } = store.getState();
      const selectsAsset = picksAsset();
      const answer = post(intent, baseRev, selectsAsset);
      const waitWithAnswer = () => {
        const logged = pending?.logged;
        pending = undefined;
        wait(intent, mode, beforeDoc, { answer, logged }, logged ?? baseRev);
      };
      const result = await (selectsAsset ? answer : soon(answer));
      if (!isActive() || store.getState().readOnly) return;
      if (!result || (!selectsAsset && needsLonger(result, conflictRetried))) return waitWithAnswer();
      if (result.ok) {
        setPending();
        if (result.inverseCommands !== undefined) intent = { ...intent, inverseCommands: result.inverseCommands };
        // Old servers cannot describe prior override presence. Never offer an undo that would silently keep an override.
        if (
          !options.ephemeral &&
          mode.kind !== 'undo' &&
          result.inverseCommands === undefined &&
          intent.commands.some((command) => command.op === 'set' || command.op === 'reset')
        ) {
          forgetSteps();
        } else {
          recordSuccess(intent, mode);
        }
        // The stream may have brought this change and newer ones already.
        const headRev = Math.max(store.getState().headRev, result.rev);
        store.setState({ headRev, saved: options.ephemeral ? 'not-saved' : 'saved', error: undefined });
        options.applyDesign?.(store.getState().doc, [], headRev, takeBack(intent, true));
        return;
      }
      if (result.kind === 'conflict' && !conflictRetried) {
        conflictRetried = true;
        let snapshot: DesignSnapshot;
        try {
          snapshot = await unsent.read();
        } catch {
          if (!isActive() || store.getState().readOnly) return;
          return selectsAsset ? fenceAsset(ASSET_NOT_SAVED) : waitWithAnswer();
        }
        if (!isActive() || store.getState().readOnly) return;
        if (selectsAsset && snapshot.rev < Math.max(result.headRev, store.getState().headRev)) {
          fenceAsset(ASSET_NOT_SAVED);
          return;
        }
        const recoveredAsset = selectsAsset
          ? { assetRecoveryGeneration: store.getState().assetRecoveryGeneration + 1 }
          : {};
        // Replaying an undo after a conflict would invent a new inverse and restore the wrong state.
        if (mode.kind !== 'normal') {
          setPending();
          forgetSteps();
          showSnapshot(snapshot, {
            saved: options.ephemeral ? 'not-saved' : 'saved',
            ...recoveredAsset,
            error: 'The design changed. Review it before retrying undo or redo.',
          });
          return;
        }
        if (initialIntent.strictBefore || (initialIntent.baseValues && snapshot.buildId !== buildId)) {
          setPending();
          showSnapshot(snapshot, {
            saved: 'not-saved',
            ...recoveredAsset,
            error: 'The build changed. Review the new defaults and try again.',
          });
          return;
        }
        try {
          intent = replayChecked(initialIntent, snapshot.doc);
        } catch {
          return selectsAsset ? fenceAsset(ASSET_NOT_SAVED) : waitWithAnswer();
        }
        beforeDoc = snapshot.doc;
        store.setState({ doc: intent.doc, headRev: snapshot.rev, buildId: snapshot.buildId, saved: 'saving' });
        setPending(intent, !selectsAsset);
        options.applyDesign?.(intent.doc, intent.patches, snapshot.rev, takeBack(intent));
        continue;
      }
      if (result.kind === 'lease-lost') return becomeReadOnly(result.holder);
      if (result.kind === 'asset-unavailable') {
        setPending();
        forgetSteps();
        try {
          const snapshot = await withDeadline(undefined, (signal) => options.api.getSnapshot(signal));
          if (!isActive()) return;
          if (!store.getState().readOnly) {
            if (snapshot.rev < store.getState().headRev) throw new Error('stale snapshot');
            showSnapshot(snapshot, {
              saved: options.ephemeral ? 'not-saved' : 'saved',
              assetRecoveryGeneration: store.getState().assetRecoveryGeneration + 1,
              error: result.message,
            });
          }
        } catch {
          if (!isActive()) return;
          if (!store.getState().readOnly) {
            store.setState({ saved: 'not-saved', readOnly: true, error: ASSET_NOT_SAVED });
          }
        }
        // Later intents were created against the rejected optimistic design; they must be retried from the snapshot.
        queueGeneration += 1;
        pushToast(store.getState().error ?? result.message);
        return;
      }
      if (selectsAsset) {
        // A disconnected POST may still finish server-side. Other failures also leave the optimistic selection unsaved.
        const uncertain = 'Could not confirm this asset was saved. Reload and try again.';
        return fenceAsset(isUnanswered(result) ? uncertain : ASSET_NOT_SAVED);
      }
      if (store.getState().headRev !== baseRev) return waitWithAnswer();
      setPending();
      // The change leaves the screen, or the next one that is saved would make this one look saved too.
      store.setState({ doc: beforeDoc, saved: options.ephemeral ? 'not-saved' : 'saved', error: REFUSED });
      options.applyDesign?.(beforeDoc, [], baseRev, () => undefined);
      pushToast(REFUSED);
      return;
    }
  }

  /** The change itself was not refused. */
  function needsLonger(result: TransactionPostResult, conflictRetried: boolean): boolean {
    if (result.ok) return false;
    if (result.kind === 'conflict') return conflictRetried;
    return isUnanswered(result) || (result.kind === 'lease-lost' && options.api.renewLease !== undefined);
  }

  function fenceAsset(message: string): void {
    pending = undefined;
    forgetSteps();
    queueGeneration += 1;
    store.setState({ saved: 'not-saved', readOnly: true, error: message });
    pushToast(message);
  }

  function forgetSteps(): void {
    history = [];
    redoHistory = [];
    store.setState(lines(history, redoHistory));
  }

  function showSnapshot({ doc, rev, buildId }: DesignSnapshot, state: Partial<EditorSessionState>): void {
    store.setState({ doc, headRev: rev, buildId, ...state });
    options.applyDesign?.(doc, [], rev);
  }

  function applyOptimistic(intent: EditorIntent, saved: 'saving' | 'retrying' = 'saving'): void {
    store.setState({ doc: intent.doc, saved, error: undefined });
    options.applyDesign?.(intent.doc, intent.patches, store.getState().headRev, takeBack(intent));
  }

  /** The step in Undo's line that this makes. */
  function recordSuccess(entry: HistoryEntry, mode: HistoryMode): EditorIntent | undefined {
    const { buildId, previewBaseline } = store.getState();
    if (previewBaseline && !isLocal(entry)) {
      const created = withCreated(previewBaseline, entry.commands);
      if (created !== previewBaseline) store.setState({ previewBaseline: created });
    }
    const step = isLocal(entry) ? entry : { ...entry, strictBuildId: buildId, play: playOf(mode) };
    ({ undo: history, redo: redoHistory } = moved(mode, step, history, redoHistory));
    store.setState({ ...lines(history, redoHistory), ...withStep(store.getState(), mode, step) });
    return mode.kind === 'undo' || isLocal(step) ? undefined : step;
  }

  async function becomeReadOnly(holder?: string): Promise<void> {
    if (!isActive()) return;
    const { line } = store.getState();
    forgetSteps();
    const isLost = queued > 0 || (pending !== undefined && pending.logged === undefined);
    pending = undefined;
    unsent.drop(isLost, holder ?? true);
    const error = holder ? `Editing moved to ${holder}` : 'The edit lease was lost';
    const readOnly = {
      saved: 'read-only',
      readOnly: true,
      steps: [],
      line,
      error,
    } satisfies Partial<EditorSessionState>;
    store.setState(readOnly);
    const snapshot = await unsent.newest();
    if (!isActive()) return;
    if (snapshot) showSnapshot(snapshot, readOnly);
    else store.setState(readOnly);
  }

  function isActive(): boolean {
    return !hasLeft && options.isActive?.() !== false;
  }

  return store;
}
