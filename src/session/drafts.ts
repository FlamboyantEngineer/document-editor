// Store mode's drafts: the unsaved content kept through the host's drafts adapter shortly after
// each change, so a reload or a crash does not lose it, and offered again on the next open.

import type { Node as ProseMirrorNode, Schema } from 'prosemirror-model';
import { withElementIds } from '../engine/element-ids.js';
import type { EditorHost, StoredDocument } from '../host/adapters.js';
import { hostResult } from '../host/host-result.js';
import type { DocumentDraft } from '../host/session-adapters.js';
import type { DocumentFile } from '../model/format/document-format.js';
import { writeDocumentFile } from '../model/format/document-format-write.js';
import type { TemplatePin } from '../model/format/template-format.js';
import { createTrailingTimer } from '../utils/trailing-timer.js';
import { storedContentKey } from './dirty.js';
import type { SessionDocument } from './document-session.js';
import { accessDrafts } from './draft-access.js';
import { createDraftReport, type DraftReport, type SessionLabels } from './draft-report.js';
import type { MergeConflict } from './merge.js';
import { mergeStoreChanges } from './merge-conflicts.js';
import { readStored, samePin } from './open-document.js';
import type { PendingEdits } from './pending-edits.js';
import type { SessionStatus } from './status.js';
import type { createStoreSaving } from './store-saving.js';
import { createValueStore, type ValueStore, type WritableStore } from './value-store.js';

/** A draft kept from an earlier visit, which the reader may restore or discard. */
export interface DraftOffer {
  /** When it was kept: an ISO 8601 date and time. */
  savedAt: string;
  /** Whether the store holds a newer save than the revision the draft was edited from. */
  outdated: boolean;
}

/** A store-mode draft as the adapter keeps it. */
type StoreDraft = Extract<DocumentDraft, { mode: 'store' }>;

/** What a document's drafts read: the content to keep now and the revision it was edited from. */
interface StoreDraftsContext {
  host: EditorHost;
  documentId: string;
  /** The document's content now, in the stored format, or null before it loads. */
  content: () => DocumentFile | null;
  conflicts: ValueStore<readonly MergeConflict[]>;
  /** The revision the content was edited from. */
  revision: () => string;
  /** How long after the last change the draft is kept, in milliseconds. */
  delay: number;
  now?: (() => Date) | undefined;
  report: DraftReport;
}

const sameContent = (one: DocumentFile, other: DocumentFile) =>
  samePin(one.template ?? null, other.template ?? null) &&
  storedContentKey(one) === storedContentKey(other);

/** The drafts of a store-mode document (DOCE-SESSION-6). */
function createStoreDrafts(context: StoreDraftsContext) {
  const { host, documentId } = context;
  const adapter = host.drafts && accessDrafts(host.drafts, documentId);
  const now = context.now ?? (() => new Date());
  // Whether the adapter may hold a draft of this document.
  let kept = false;
  // While a draft is offered, no other replaces it.
  let held = false;
  let closed = false;

  const keepNow = () => {
    cancel();
    if (!adapter || held || closed) return;
    const content = context.content();
    if (!content) return;
    const conflicts = context.conflicts.get();
    kept = true;
    const draft: StoreDraft = {
      mode: 'store',
      content,
      baseRevision: context.revision(),
      savedAt: now().toISOString(),
    };
    if (conflicts.length) draft.conflicts = structuredClone(conflicts);
    void adapter.put(draft).then(context.report.kept);
  };
  const { schedule, cancel } = createTrailingTimer(context.delay, keepNow);
  const clear = () => {
    cancel();
    if (!adapter || !kept || held || closed) return;
    kept = false;
    void adapter.clear('store').then(context.report.cleared);
  };

  return {
    /**
     * The draft kept for the document, when it holds other content than the store does; a draft
     * the store already holds is cleared. The draft is then held until `release`.
     */
    read: async (
      stored: StoredDocument,
    ): Promise<{ draft: StoreDraft; offer: DraftOffer } | null> => {
      const read = await adapter?.get('store');
      const draft = read?.ok ? read.value : null;
      if (draft?.mode !== 'store' || closed) return null;
      kept = true;
      held = false;
      if (!draft.conflicts?.length && sameContent(draft.content, stored.content)) {
        clear();
        return null;
      }
      held = true;
      const offer = { savedAt: draft.savedAt, outdated: draft.baseRevision !== stored.revision };
      return { draft, offer };
    },
    /** Ends the hold of an offered draft: it is replaced by the next change, or removed. */
    release: (discard: boolean) => {
      held = false;
      if (discard) clear();
    },
    /** Keeps the content after a pause when it is unsaved, and removes the draft when not. */
    changed: (dirty: boolean) => {
      if (!dirty) {
        clear();
        return;
      }
      if (!adapter || held || closed) return;
      schedule();
    },
    /** Keeps the content at once when it is unsaved, such as when the page goes away. */
    keepNow: (dirty: boolean) => {
      if (dirty) keepNow();
    },
    close: () => {
      cancel();
      closed = true;
    },
  };
}

/** What a session's drafts work with. */
interface SessionDraftsContext {
  host: EditorHost;
  documentId: string;
  schema: Schema;
  /** How long after the last change the draft is kept, in milliseconds. */
  delay: number;
  document: WritableStore<SessionDocument | null>;
  status: WritableStore<SessionStatus>;
  conflicts: ValueStore<readonly MergeConflict[]>;
  labels?: Partial<SessionLabels> | undefined;
  pending: PendingEdits;
  /** Publishes the restored body and pin together while the offer is current. */
  applyDraft(change: {
    doc: ProseMirrorNode;
    pin: TemplatePin | null;
    current: () => boolean;
    commit: () => void;
  }): Promise<boolean>;
  /** The session's saving, once the document is loaded. */
  saving: () => Pick<
    StoreSaving,
    'baseline' | 'rebase' | 'inFlight' | 'hasUnsavedChanges' | 'changeCount'
  > | null;
}

type StoreSaving = ReturnType<typeof createStoreSaving>;

// Use the same canonical form as a live refresh. With no history, an empty base makes
// competing versions of the same block a conflict rather than overwriting either one.
async function draftBase(context: SessionDraftsContext, draft: StoreDraft) {
  const store = context.host.versions;
  const loaded =
    store && (await hostResult(() => store.load(context.documentId, draft.baseRevision)));
  if (loaded?.ok) {
    const read = readStored(loaded.value, context.schema);
    if (read.ok) return writeDocumentFile(read.value.doc, { template: loaded.value.template });
  }
  const doc = context.schema.topNodeType.createAndFill();
  return doc && writeDocumentFile(doc);
}

// Merge an older draft against the actual baseline before publishing it. A save arriving
// while the template loads can advance that baseline. Only local edits cancel restoration.
async function showDraft(
  context: SessionDraftsContext,
  draft: StoreDraft,
  current: () => boolean,
): Promise<boolean> {
  const saver = context.saving();
  const original = readStored(draft.content, context.schema);
  if (!saver || !original.ok) return false;
  const initial = saver.baseline();
  const changes = saver.changeCount();
  const base =
    initial.revision === draft.baseRevision ? initial.content : await draftBase(context, draft);
  if (!base) return false;
  while (current() && saver.changeCount() === changes) {
    const pending = saver.inFlight();
    if (pending) {
      await pending;
      continue;
    }
    const latest = saver.baseline();
    const merged =
      latest.revision === draft.baseRevision
        ? null
        : mergeStoreChanges(
            {
              base,
              mine: writeDocumentFile(original.value.doc, { template: draft.content.template }),
              theirs: latest.content,
            },
            draft.conflicts,
          );
    const read = merged ? readStored(merged.content, context.schema) : original;
    const { content, conflicts } = merged ?? draft;
    if (!read.ok) return false;
    const unchanged = () => saver.baseline() === latest && !saver.inFlight();
    const applied = await context.applyDraft({
      doc: withElementIds(read.value.doc),
      pin: content.template ?? null,
      current: () => current() && saver.changeCount() === changes && unchanged(),
      commit: () => saver.rebase(conflicts),
    });
    if (applied || unchanged()) return applied;
  }
  return false;
}

/**
 * A store-mode session's drafts: kept while changes are unsaved, offered when the document opens,
 * restored or discarded (DOCE-SESSION-6).
 */
export function createSessionDrafts(context: SessionDraftsContext) {
  const { document, pending, saving } = context;
  const offer = createValueStore<DraftOffer | null>(null);
  let offered: StoreDraft | null = null;
  let closed = false;
  const kept = createStoreDrafts({
    ...context,
    report: createDraftReport(context, context.status),
    content: () => {
      const shown = document.get();
      if (!shown || !unsaved()) return null;
      return writeDocumentFile(shown.state.doc, { template: shown.pin });
    },
    revision: () => saving()?.baseline().revision ?? '',
  });
  const unsaved = () => saving()?.hasUnsavedChanges() ?? false;
  // A new document is kept after a pause while unsaved, and a saved one's draft removed.
  let previous = document.get();
  const keepNow = () => {
    pending.commit();
    kept.keepNow(unsaved());
  };
  const stops = [
    document.subscribe((shown) => {
      const changed =
        shown?.state.doc !== previous?.state.doc ||
        !samePin(shown?.pin ?? null, previous?.pin ?? null);
      previous = shown;
      if (!changed) return;
      kept.changed(true);
    }),
    context.conflicts.subscribe(() => kept.changed(unsaved())),
    context.status.subscribe((status) => {
      if (!status.dirty) kept.changed(false);
    }),
    context.host.lifecycle?.subscribe((event) => {
      if (!closed && (event === 'hidden' || event === 'leaving')) keepNow();
    }) ?? (() => undefined),
  ];
  const end = (discard: boolean) => {
    offered = null;
    kept.release(discard);
    kept.changed(unsaved());
    offer.set(null);
  };

  const restore = async () => {
    const draft = offered;
    const restored = draft ? await showDraft(context, draft, () => offered === draft) : false;
    if (restored) end(false);
    return restored;
  };
  return {
    members: {
      draft: offer as ValueStore<DraftOffer | null>,
      restoreDraft: restore,
      discardDraft: () => {
        if (offered) end(true);
      },
    },
    /** Reads the draft kept for the stored document, to offer it. */
    load: async (stored: StoredDocument) => {
      const read = await kept.read(stored);
      offered = read?.draft ?? null;
      offer.set(read?.offer ?? null);
    },
    close: () => {
      if (closed) return;
      closed = true;
      offered = null;
      try {
        keepNow();
      } finally {
        for (const stop of stops) stop();
        kept.close();
      }
    },
  };
}
