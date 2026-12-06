// Store mode's saving: a baseline of what the store holds, changes measured against it, saves one
// at a time against the revision they were edited from, and automatic saves after a pause.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { withElementIds } from '../engine/element-ids.js';
import type { EditorHost, HostError, StoredDocument } from '../host/adapters.js';
import { hostResult } from '../host/host-result.js';
import type { DocumentFile } from '../model/format/document-format.js';
import { writeDocumentFile } from '../model/format/document-format-write.js';
import type { TemplatePin } from '../model/format/template-format.js';
import { createTrailingTimer } from '../utils/trailing-timer.js';
import { isFunction } from '../utils/value-guards.js';
import { contentKey, storedContentKey } from './dirty.js';
import type { SessionDocument, SessionStateUpdate } from './document-session.js';
import { samePin } from './open-document.js';
import { createSaveRetry } from './save-retry.js';
import type { SessionStatus } from './status.js';
import type { WritableStore } from './value-store.js';

/** What the store holds: its content as the editor read it, at a revision, with its pin. */
interface StoreBaseline {
  /** The content as stored, without identity (`contentKey`). */
  key: string;
  /** Whether the stored document has no content. */
  empty: boolean;
  /**
   * Whether the stored document's element ids need repair: an element without a valid id of its
   * own. Its repair is then a change to save, once, so every opening reads the same ids.
   */
  repairDue: boolean;
  revision: string;
  sequence: number;
  pin: TemplatePin | null;
  /** The content as stored, which a merge reads as the base the reader edited from. */
  content: DocumentFile;
}

/** The baseline of a document the editor read from the store: `doc` is its content as read. */
export function storeBaseline(doc: ProseMirrorNode, stored: StoredDocument): StoreBaseline {
  return {
    key: contentKey(doc),
    empty: isEmptyDocument(doc),
    repairDue: needsIdRepair(doc),
    revision: stored.revision,
    sequence: stored.sequence,
    pin: stored.content.template ?? null,
    // Written back from the document as read, so a merge compares it with the reader's version in
    // the one form the editor writes.
    content: writeDocumentFile(doc, { template: stored.content.template ?? null }),
  };
}

/** What store-mode saving reads and writes. */
interface StoreSavingContext {
  host: EditorHost;
  documentId: string;
  status: WritableStore<SessionStatus>;
  /** The document and pin to save now. */
  current: () => { doc: ProseMirrorNode; pin: TemplatePin | null } | null;
  autosaveDelay: number;
  /**
   * Called when the store refuses a save as `conflict`, with the document stored now when the
   * host gives it; the session merges it in and `rebase`s.
   */
  onConflict: (current: StoredDocument | null) => Promise<void>;
}

/** Whether a document has an element without a valid id of its own, which a repair would give. */
function needsIdRepair(doc: ProseMirrorNode): boolean {
  return withElementIds(doc) !== doc;
}

/** Whether a document holds no content: no text and no object, only empty blocks. */
function isEmptyDocument(doc: ProseMirrorNode): boolean {
  let empty = true;
  doc.descendants((node) => {
    if (!empty) return false;
    if ((node.isText && node.text?.trim()) || (node.isLeaf && !node.isText)) empty = false;
    return empty;
  });
  return empty;
}

// How many saves a flush makes while other writers' saves keep refusing its own.
const flushAttempts = 3;

// What saving keeps between saves.
interface SavingState {
  baseline: StoreBaseline;
  dirty: boolean;
  closed: boolean;
  // Whether saving waits for the reader to settle a merge's conflicts.
  held: boolean;
}

interface Saver {
  context: StoreSavingContext;
  state: SavingState;
  schedule: () => void;
}

const patchStatus = ({ status }: StoreSavingContext, next: Partial<SessionStatus>) =>
  status.set({ ...status.get(), ...next });

const changedSince = (
  baseline: StoreBaseline,
  { doc, pin }: { doc: ProseMirrorNode; pin: TemplatePin | null },
) =>
  !samePin(pin, baseline.pin) ||
  contentKey(doc) !== baseline.key ||
  (baseline.repairDue && !needsIdRepair(doc));

// An automatic save may preserve an empty document, but only the writer may clear a stored one.
const wouldEmpty = (baseline: StoreBaseline, doc: ProseMirrorNode) =>
  !baseline.empty && isEmptyDocument(doc);

// One save of what the document holds now; a change made meanwhile stays to save.
// It answers why the store refused it, or null.
async function saveOnce(
  { context, state, schedule }: Saver,
  automatic: boolean,
): Promise<HostError | null> {
  const current = context.current();
  if (!current || !state.dirty || state.closed || state.held) return null;
  if (automatic && wouldEmpty(state.baseline, current.doc)) return null;
  // A document changed back to what the store holds has nothing to save.
  if (!changedSince(state.baseline, current)) {
    state.dirty = false;
    patchStatus(context, { save: 'saved', error: null, dirty: false });
    return null;
  }
  const { doc, pin } = current;
  patchStatus(context, { save: 'saving', error: null });
  const content = writeDocumentFile(doc, { template: pin });
  const result = await hostResult(() =>
    context.host.documents.save(context.documentId, {
      content,
      baseRevision: state.baseline.revision,
    }),
  );
  if (state.closed) return null;
  if (!result.ok) {
    patchStatus(context, { save: 'error', error: result.error });
    if (result.error.kind === 'conflict') await context.onConflict(result.error.current ?? null);
    return result.error;
  }
  state.baseline = {
    key: storedContentKey(content),
    empty: isEmptyDocument(doc),
    repairDue: needsIdRepair(doc),
    revision: result.value.revision,
    sequence: result.value.sequence,
    pin,
    content,
  };
  const after = context.current();
  state.dirty = after !== null && changedSince(state.baseline, after);
  patchStatus(context, { save: state.dirty ? 'dirty' : 'saved', dirty: state.dirty });
  if (state.dirty) schedule();
  return null;
}

// Measures the document now against the baseline, and saves it after a pause when it changed.
function remeasure({ context, state, schedule }: Saver) {
  const current = context.current();
  state.dirty = current !== null && changedSince(state.baseline, current);
  const { dirty } = state;
  if (state.held) {
    patchStatus(context, { save: 'error', error: { kind: 'conflict' }, dirty });
    return;
  }
  // A document taken in clean, before the reader saved anything, has nothing saved to report.
  const clean = context.status.get().save === 'idle' ? 'idle' : 'saved';
  patchStatus(context, { save: dirty ? 'dirty' : clean, error: null, dirty });
  if (dirty) schedule();
}

/** Saving for a store-mode session, from the baseline it was loaded at. */
export function createStoreSaving(context: StoreSavingContext, initial: StoreBaseline) {
  const state: SavingState = { baseline: initial, dirty: false, closed: false, held: false };
  let saving: Promise<void> | null = null;
  const pause = createTrailingTimer(context.autosaveDelay, () => void save(true));
  const retry = createSaveRetry(() => void save(true), context.host.lifecycle);
  const cancelTimer = () => {
    pause.cancel();
    retry.cancel();
  };
  const saver: Saver = {
    context,
    state,
    schedule: () => {
      if (!state.closed) pause.schedule();
    },
  };

  const save = (automatic: boolean): Promise<void> => {
    cancelTimer();
    // A save waits for the one in flight, then saves what changed meanwhile.
    // A save never rejects: what throws reads as an unavailable host (DOCE-SESSION-2.2).
    const once = async () => {
      const saved = await hostResult(async () => ({
        ok: true,
        value: await saveOnce(saver, automatic),
      }));
      if (state.closed) return;
      if (!saved.ok) patchStatus(context, { save: 'error', error: saved.error });
      retry.settle(saved.ok ? saved.value : saved.error);
    };
    const run = saving ? saving.then(once) : once();
    const tracked = run.finally(() => {
      if (saving === tracked) saving = null;
    });
    saving = tracked;
    return tracked;
  };

  return {
    /** What the store holds, as the session last read or saved it. */
    baseline: () => state.baseline,
    /** Resolves once no save is in flight. */
    settled: () => saving ?? Promise.resolve(),
    /**
     * Takes a newer stored document as the baseline, `doc` being its content as read, then measures
     * the document against it; `hold` keeps it from saving until `release`.
     */
    rebase: (stored: StoredDocument, { doc, hold }: { doc: ProseMirrorNode; hold: boolean }) => {
      state.baseline = storeBaseline(doc, stored);
      state.held = hold;
      remeasure(saver);
    },
    /** Lets saving go on once the reader settled the conflicts. */
    release: () => {
      state.held = false;
      remeasure(saver);
    },
    /** Measures a new document against the baseline and saves it after a pause when it changed. */
    changed: (doc: ProseMirrorNode, pin: TemplatePin | null) => {
      retry.reset();
      if (!state.dirty) {
        state.dirty = changedSince(state.baseline, { doc, pin });
        if (!state.dirty) return;
        if (!state.held) patchStatus(context, { save: 'dirty', dirty: true });
      }
      if (!state.held) saver.schedule();
    },
    save: () => save(false),
    flush: async () => {
      // A held field can be the only change. Reading it commits it before the dirty check.
      if (!state.dirty && !state.closed) context.current();
      cancelTimer();
      // A save the store refuses for another writer's is merged into theirs and left to save. The
      // flush saves that merge too, once for each save it meets, rather than report it unsaved.
      for (let attempt = 0; attempt < flushAttempts && state.dirty && !state.held; attempt += 1) {
        const { revision } = state.baseline;
        await save(true);
        if (state.baseline.revision === revision) break;
      }
      if (saving) await saving;
      return !state.held && !state.dirty;
    },
    hasUnsavedChanges: () => state.dirty,
    close: () => {
      state.closed = true;
      cancelTimer();
      retry.close();
    },
  };
}

// Commits the editor's new state, measuring a changed document for saving.
export function commitState(
  {
    document,
    saving,
  }: {
    document: WritableStore<SessionDocument | null>;
    saving: ReturnType<typeof createStoreSaving> | null;
  },
  update: SessionStateUpdate,
) {
  const shown = document.get();
  if (!shown) return;
  const state = isFunction(update) ? update(shown.state) : update;
  if (state === shown.state) return;
  document.set({ ...shown, state });
  if (state.doc !== shown.state.doc) saving?.changed(state.doc, shown.pin);
}
