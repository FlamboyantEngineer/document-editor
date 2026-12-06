// A room-mode session's drafts (DOCE-SESSION-6.10): the room's draft kept through the host's drafts
// adapter while the session is connected, and, when the room refuses a draft for belonging to an
// older generation, what the draft held beyond the room's confirmed state merged into the new
// generation's document, with the blocks that could not be placed left for the reader to settle.
// The realtime library loads only with the offline module, on demand (DOCE-SESSION-3.1).

import type { Schema } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import type { RoomDrafts } from '../collab/offline.js';
import { createElementId } from '../engine/element-ids.js';
import { replaceDocumentContent } from '../engine/replace-document-content.js';
import type { EditorHost } from '../host/adapters.js';
import type { RoomState } from '../host/session-adapters.js';
import type { DocumentFile } from '../model/format/document-format.js';
import { writeDocumentFile } from '../model/format/document-format-write.js';
import { accessDrafts } from './draft-access.js';
import { createDraftReport, type DraftReport, type SessionLabels } from './draft-report.js';
import { type MergeConflict, mergeDocuments } from './merge.js';
import { findConflictVersion, type MergeChoice, resolveMergeConflict } from './merge-conflicts.js';
import { readStored } from './open-document.js';
import type { OpenedRoom, RoomDraft } from './room-open.js';
import { roomRefusal } from './room-status.js';
import type { SessionStores } from './store-session.js';

/** What a room session's drafts work with. */
interface RoomDraftsContext {
  host: EditorHost;
  documentId: string;
  schema: Schema;
  stores: SessionStores;
  labels?: Partial<SessionLabels> | undefined;
}

// What keeps the draft of the current connection: `keeper` once the offline module has loaded.
interface Keeping {
  stop: () => void;
  keeper: RoomDrafts | null;
  closed: boolean;
  report: DraftReport;
}

const loadOffline = () => import('../collab/offline.js');
const SWAPPED: Record<MergeChoice, MergeChoice> = { mine: 'theirs', theirs: 'mine', both: 'both' };
type SendRoomDocument = Awaited<ReturnType<typeof loadOffline>>['sendRoomDocument'];

// Keeps the room's draft once no leftover waits for the reader, so a reload keeps them too.
async function keepDraft(context: RoomDraftsContext, keeping: Keeping, room: OpenedRoom) {
  const { host, documentId, stores } = context;
  const drafts = host.drafts;
  if (!drafts || keeping.closed || stores.conflicts.get().length > 0) return;
  let stopped = false;
  keeping.stop = () => {
    stopped = true;
  };
  const { keepRoomDrafts } = await loadOffline();
  if (stopped || keeping.closed) return;
  const kept = keepRoomDrafts({
    documentId,
    drafts,
    connection: room.connection,
    lifecycle: host.lifecycle,
    restored: room.draft,
    onKept: keeping.report.kept,
  });
  keeping.keeper = kept;
  keeping.stop = () => {
    kept.stop();
    if (keeping.keeper === kept) keeping.keeper = null;
  };
}

// The draft of a refused room's document as it is now, kept at once so a reload merges it too.
// The refusal locks the document, so nothing changes while the offline module loads.
async function refusedDraft(
  { host, documentId }: RoomDraftsContext,
  keeping: Keeping,
  { room, opened }: { room: OpenedRoom; opened: RoomDraft },
) {
  const { captureRoomDraft } = await loadOffline();
  const connection = room.connection;
  const draft =
    keeping.keeper?.capture() ?? captureRoomDraft(connection, { confirmed: opened.confirmed });
  // A storage worker may take ownership of its buffers. The generation merge still needs them.
  if (host.drafts)
    void accessDrafts(host.drafts, documentId)
      .put(structuredClone(draft))
      .then(keeping.report.kept);
  return draft;
}

// The room shows its own side of an unresolved edit. If that side deleted the block, restore
// just its insertion from the merge, retaining any later room edits and other pending choices.
function settleDraftConflict(
  content: DocumentFile,
  leftover: MergeConflict,
  { choice, placements }: { choice: MergeChoice; placements: DocumentFile | null },
) {
  const swapped = { ...leftover, mine: leftover.theirs, theirs: leftover.mine };
  const resolved = resolveMergeConflict(content, swapped, {
    choice: SWAPPED[choice],
    newId: createElementId,
  });
  if (resolved !== content || !placements || leftover.theirs !== null || choice !== 'mine')
    return resolved;
  const base = resolveMergeConflict(placements, leftover, {
    choice: 'theirs',
    newId: createElementId,
  });
  if (base === placements) return content;
  const merged = mergeDocuments({ base, mine: content, theirs: placements });
  return !merged.conflicts.length && findConflictVersion(merged.content, leftover)
    ? merged.content
    : content;
}

/** A room session's drafts, for one room connection after another. */
export function createRoomDrafts(context: RoomDraftsContext) {
  const { schema, stores } = context;
  const { document, conflicts } = stores;
  let placements: DocumentFile | null = null;
  const keeping: Keeping = {
    stop: () => undefined,
    keeper: null,
    closed: false,
    report: createDraftReport(context, stores.status),
  };
  const keep = (room: OpenedRoom) => keepDraft(context, keeping, room);

  // Shows a state the session changed and sends its document to the room, so the change reaches
  // every writer and the editor's binding keeps it.
  const show = (room: OpenedRoom, state: EditorState, send: SendRoomDocument) => {
    const shown = document.get();
    if (!shown) return;
    send(room.connection.doc, { from: shown.state, to: state });
    document.set({ ...shown, state });
  };

  return {
    /**
     * Starts on a connected room: merges `merged`, a draft of an older generation, into the room's
     * document first, then keeps the room's draft.
     */
    start: async (room: OpenedRoom, merged: RoomDraft | null) => {
      if (merged) {
        const { mergeRoomDraft, sendRoomDocument } = await loadOffline();
        const shown = document.get();
        if (!shown || keeping.closed) return;
        placements = null;
        const merge = mergeRoomDraft(shown.state, merged, {
          schema,
          onDeletedPlacements: (content) => {
            placements = content;
          },
        });
        if (merge.transaction) show(room, shown.state.apply(merge.transaction), sendRoomDocument);
        conflicts.set(merge.leftovers);
      }
      await keep(room);
    },
    /**
     * Calls `onRefused` when the room refuses the draft the session opened on for its generation,
     * once the connection's state change is through, with the draft of the document as it is by
     * then: the reader may have gone on editing it since it opened.
     */
    follow: (room: OpenedRoom, onRefused: (draft: RoomDraft) => void) => {
      const { draft } = room;
      if (!draft) return () => undefined;
      let refused = false;
      const check = (state: RoomState) => {
        if (refused || roomRefusal(state)?.kind !== 'conflict') return;
        refused = true;
        void refusedDraft(context, keeping, { room, opened: draft }).then(onRefused);
      };
      // The room may have refused it before the session follows.
      const stop = room.connection.subscribe(check);
      queueMicrotask(() => check(room.connection.getState()));
      return stop;
    },
    /** Settles a leftover: the reader's version, the room's, or both; then keeps the draft. */
    resolve: async (room: OpenedRoom | null, id: string, choice: MergeChoice) => {
      const leftover = conflicts.get().find((each) => each.id === id);
      const shown = document.get();
      if (!leftover || !shown || !room) return;
      const content = writeDocumentFile(shown.state.doc, { template: shown.pin });
      const resolved = settleDraftConflict(content, leftover, { choice, placements });
      if (resolved === content) return;
      const read = readStored(resolved, schema);
      if (!read.ok) return;
      const { sendRoomDocument } = await loadOffline();
      if (document.get() !== shown || keeping.closed) return;
      const change = replaceDocumentContent(shown.state, read.value.doc);
      const { state, transactions } = shown.state.applyTransaction(change);
      if (change.docChanged && !transactions.length) return;
      show(room, state, sendRoomDocument);
      conflicts.set(conflicts.get().filter((each) => each !== leftover));
      if (!conflicts.get().length) placements = null;
      void keep(room);
    },
    /** Stops keeping the draft of the current connection. */
    stop: () => keeping.stop(),
    close: () => {
      placements = null;
      keeping.closed = true;
      keeping.stop();
    },
  };
}
