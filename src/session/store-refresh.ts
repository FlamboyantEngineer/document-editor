// Taking in what another writer saved, in store mode: when a save conflicts, or the store says the
// document was saved elsewhere, the session reads the stored document and, when the reader has
// changes of their own, merges them into it by element id. The editor's document then changes only
// where the stored one differs, so the caret stays. Blocks both changed wait for the reader.

import type { Node as ProseMirrorNode, Schema } from 'prosemirror-model';
import { createElementId, withElementIds } from '../engine/element-ids.js';
import { replaceDocumentContent } from '../engine/replace-document-content.js';
import type { EditorHost, SavedState, StoredDocument } from '../host/adapters.js';
import { hostResult } from '../host/host-result.js';
import { writeDocumentFile } from '../model/format/document-format-write.js';
import type { TemplatePin } from '../model/format/template-format.js';
import type { SessionDocument } from './document-session.js';
import type { DocumentMerge, MergeConflict } from './merge.js';
import { type MergeChoice, mergeStoreChanges, resolveMergeConflict } from './merge-conflicts.js';
import { loadPinnedTemplate, readStored, samePin } from './open-document.js';
import type { PendingEdits } from './pending-edits.js';
import { type createStoreSaving, storeBaseline } from './store-saving.js';
import type { WritableStore } from './value-store.js';

type StoreSaving = ReturnType<typeof createStoreSaving>;

/** What taking in another writer's saves reads and writes. */
interface StoreRefreshContext {
  host: EditorHost;
  documentId: string;
  schema: Schema;
  signal: AbortSignal;
  document: WritableStore<SessionDocument | null>;
  /** The conflicts the reader has yet to settle. */
  conflicts: WritableStore<readonly MergeConflict[]>;
  saving: () => StoreSaving | null;
  followTemplate: (pin: TemplatePin | null, saved: SavedState | null) => void;
  /** The edits the editor holds back, committed before the reader's changes are merged. */
  pending?: PendingEdits | undefined;
}

// Shows `content` in the editor under `template`, the one it pins, changing only what differs.
function showContent(
  context: StoreRefreshContext,
  { content, conflicts, doc }: DocumentMerge & { doc?: ProseMirrorNode },
  {
    template,
    saved,
    baseline,
  }: {
    template: SessionDocument['template'];
    saved?: SavedState | null;
    baseline?: ReturnType<typeof storeBaseline>;
  },
): void {
  const shown = context.document.get();
  if (!shown) return;
  if (!doc) {
    const read = readStored(content, context.schema);
    if (!read.ok) return;
    doc = read.value.doc;
  }
  const change = replaceDocumentContent(shown.state, withElementIds(doc));
  const { state, transactions } = shown.state.applyTransaction(change);
  if (change.docChanged && !transactions.length) return;
  const pin = content.template ?? null;
  const changedPin = !samePin(shown.pin, pin);
  context.document.set(
    {
      ...shown,
      state,
      template,
      pin,
      templateUpdate: changedPin ? null : shown.templateUpdate,
    },
    () => context.saving()?.rebase(conflicts, baseline),
  );
  if (changedPin) context.followTemplate(pin, saved ?? null);
}

// A notification can arrive while a save is in flight or the session is closing.
function newerBaseline(context: StoreRefreshContext, stored: StoredDocument) {
  const saving = context.saving();
  if (!saving || context.signal.aborted || stored.sequence <= saving.baseline().sequence)
    return null;
  const read = readStored(stored.content, context.schema);
  if (!read.ok) return null;
  const doc = read.value.doc;
  return { saving, doc, baseline: storeBaseline(doc, stored) };
}

// Takes in a stored document newer than the baseline, merging the reader's changes into it. The
// merge is of the document as it is when it is shown: while a template the merge pins loads, the
// reader may type and another save may be taken in, so the merge made before is not shown.
async function takeIn(
  context: StoreRefreshContext,
  stored: StoredDocument,
  waitForSave: boolean,
): Promise<void> {
  const newer = newerBaseline(context, stored);
  if (!newer) return;
  const { saving, baseline } = newer;
  let loaded: {
    pin: TemplatePin | null;
    template: SessionDocument['template'];
    saved: SavedState | null;
  } | null = null;
  while (!context.signal.aborted) {
    // A save can start during the document or template load. It may already take in this change
    // through its conflict response, and that path is itself part of the save.
    const pending = waitForSave ? saving.inFlight() : null;
    if (pending) {
      await pending;
      continue;
    }
    context.pending?.commit();
    const shown = context.document.get();
    if (!shown || stored.sequence <= saving.baseline().sequence) return;
    const merge = saving.hasUnsavedChanges()
      ? mergeStoreChanges(
          {
            base: saving.baseline().content,
            mine: writeDocumentFile(shown.state.doc, { template: shown.pin }),
            theirs: baseline.content,
          },
          context.conflicts.get(),
        )
      : { content: stored.content, conflicts: [], doc: newer.doc };
    const pin = merge.content.template ?? null;
    if (samePin(pin, shown.pin)) {
      showContent(context, merge, { template: shown.template, baseline });
      return;
    }
    if (loaded && samePin(pin, loaded.pin)) {
      showContent(context, merge, { ...loaded, baseline });
      return;
    }
    const next = await loadPinnedTemplate(context.host, pin, context.signal);
    if (!next.ok) return;
    loaded = { pin, ...next.value };
  }
}

/** Takes in another writer's saves for a store-mode session, and settles their conflicts. */
export function createStoreRefresh(context: StoreRefreshContext) {
  const { host, documentId, signal } = context;
  // One stored document is taken in at a time, after any save in flight.
  let queue = Promise.resolve();
  const enqueue = (run: () => Promise<void>) => {
    queue = queue.then(run, run);
    return queue;
  };
  const load = async () => {
    const stored = await hostResult(() => host.documents.load(documentId, { signal }));
    return stored.ok && !signal.aborted ? stored.value : null;
  };
  let latest = -Infinity;
  const takeLatest = () =>
    enqueue(async () => {
      await context.saving()?.inFlight();
      const saving = context.saving();
      if (!saving || signal.aborted || latest <= saving.baseline().sequence) return;
      const stored = await load();
      if (stored) await takeIn(context, stored, true);
    });
  return {
    /** A save conflicted: takes in the stored document, loading it when the host gave none. */
    onConflict: async (current: StoredDocument | null) => {
      const stored = current ?? (await load());
      if (stored) await takeIn(context, stored, false);
    },
    /** Follows the store's saves, taking in each one newer than the session's (DOCE-SESSION-7.1). */
    follow: () =>
      host.documents.subscribe?.(documentId, (state) => {
        latest = Math.max(latest, state.sequence);
        if (context.saving()) void takeLatest();
      }) ?? (() => undefined),
    hasNewer: (sequence: number) => latest > sequence,
    takeLatest,
    /** Settles one conflict by the reader's choice; saving goes on once none is left. */
    resolve: (id: string, choice: MergeChoice) => {
      const conflict = context.conflicts.get().find((each) => each.id === id);
      const shown = context.document.get();
      if (!conflict || !shown) return;
      const content = writeDocumentFile(shown.state.doc, { template: shown.pin });
      const resolved = resolveMergeConflict(content, conflict, { choice, newId: createElementId });
      // Settling a conflict leaves the pin, and so the template, as shown.
      if (resolved === content || signal.aborted) return;
      const conflicts = context.conflicts.get().filter((each) => each !== conflict);
      showContent(context, { content: resolved, conflicts }, shown);
    },
  };
}
