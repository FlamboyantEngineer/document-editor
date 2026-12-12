// A room-mode session's drafts (DOCE-SESSION-6.10): the room's draft kept through the host's drafts
// adapter while the session is connected, and, when the room refuses a draft for belonging to an
// older generation, what the draft held beyond the room's confirmed state merged into the new
// generation's document, with the blocks that could not be placed left for the reader to settle.

import type { Schema } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import {
  captureRoomDraft,
  keepRoomDrafts,
  type RoomDrafts,
  sendRoomDocument,
} from '../collab/offline.js';
import { createElementId } from '../engine/element-ids.js';
import { replaceDocumentContent } from '../engine/replace-document-content.js';
import type { EditorHost, HostError } from '../host/adapters.js';
import type { RoomState } from '../host/session-adapters.js';
import type { DocumentFile } from '../model/format/document-format.js';
import { writeDocumentFile } from '../model/format/document-format-write.js';
import type { DocumentSession } from './document-session.js';
import { createDraftReport, type SessionLabels } from './draft-report.js';
import { type MergeConflict, mergeDocuments } from './merge.js';
import { findConflictVersion, type MergeChoice, resolveMergeConflict } from './merge-conflicts.js';
import { failure, readStored } from './open-document.js';
import type { OpenedRoom, RoomDraft } from './room-open.js';
import type { RoomChoices } from './room-read.js';
import { roomRefusal } from './room-status.js';
import type { SessionStores } from './store-session.js';

/** What a room session's drafts work with. */
interface RoomDraftsContext {
  host: EditorHost;
  documentId: string;
  schema: Schema;
  stores: SessionStores;
  labels?: Partial<SessionLabels> | undefined;
  isCurrent: (room: OpenedRoom) => boolean;
  setTemplate: DocumentSession['setTemplate'];
}

const SWAPPED: Record<MergeChoice, MergeChoice> = { mine: 'theirs', theirs: 'mine', both: 'both' };
const NO_STORAGE: HostError = failure(
  'unavailable',
  'This device cannot keep edits with unresolved changes. Resolve them to continue editing.',
);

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

function currentDocument(context: RoomDraftsContext, room: OpenedRoom) {
  const shown = context.stores.document.get();
  const { binding } = room;
  if (!shown || !context.isCurrent(room) || !binding.owns(shown.state)) return null;
  const held = binding.held(shown.state);
  if (held === shown.state) return shown;
  return { ...shown, state: held };
}

// Send the settlement before retiring the choice, even if the view follows session state
// asynchronously. A synchronous reload takes precedence over the settled state.
function showDraftState(
  { stores: { document }, isCurrent }: RoomDraftsContext,
  room: OpenedRoom,
  state: EditorState,
) {
  const shown = document.get();
  const { binding } = room;
  const currentBinding = () => isCurrent(room) && room.binding === binding;
  if (!shown || !currentBinding() || !binding.owns(state)) return false;
  if (binding.bound) {
    if (!binding.commit(state)) return false;
  } else sendRoomDocument(room.connection.doc, { from: shown.state, to: state });
  const current = document.get();
  if (!currentBinding()) return false;
  if (current?.state === shown.state) document.set({ ...current, state: binding.held(state) });
  return currentBinding();
}

function settleBlock(
  context: RoomDraftsContext,
  room: OpenedRoom,
  {
    leftover,
    choice,
    placements,
  }: {
    leftover: MergeConflict;
    choice: MergeChoice;
    placements: DocumentFile | null;
  },
) {
  const shown = currentDocument(context, room);
  if (!shown) return false;
  const content = writeDocumentFile(shown.state.doc, { template: shown.pin });
  const resolved = settleDraftConflict(content, leftover, { choice, placements });
  if (resolved === content) return false;
  const read = readStored(resolved, context.schema);
  if (!read.ok) return false;
  const change = replaceDocumentContent(shown.state, read.value.doc);
  const { state, transactions } = shown.state.applyTransaction(change);
  if (change.docChanged && !transactions.length) return false;
  return showDraftState(context, room, state);
}

// Refuse recovery only once per connection. The provider may already have reported its refusal
// before the document is displayed, or this can be the first visit, with no cached draft at all.
function followRefusal(
  room: OpenedRoom,
  capture: () => RoomDraft,
  onRefused: (draft: RoomDraft) => void,
) {
  let stopped = false;
  const check = (state: RoomState) => {
    if (stopped || roomRefusal(state)?.kind !== 'conflict') return;
    stopped = true;
    // Let the provider finish closing the refused socket before destroying it.
    const draft = capture();
    queueMicrotask(() => onRefused(draft));
  };
  const stop = room.connection.subscribe(check);
  check(room.connection.getState());
  return () => {
    stopped = true;
    stop();
  };
}

/** A room session's drafts, for one room connection after another. */
export function createRoomDrafts(context: RoomDraftsContext) {
  const { stores, host, documentId, isCurrent } = context;
  const { conflicts } = stores;
  const report = createDraftReport(context, stores.status);
  let placements: DocumentFile | null = null;
  let keeper: RoomDrafts | null = null;
  const stop = () => {
    keeper?.stop();
    keeper = null;
  };
  const choices = () => ({ conflicts: conflicts.get(), placements });
  const retry = async (room: OpenedRoom) => {
    if (!host.drafts && conflicts.get().length) room.draftError.set(NO_STORAGE);
    else await keeper?.flush();
    return isCurrent(room) && !room.draftError.get();
  };
  return {
    start: async (room: OpenedRoom, initial?: RoomChoices) => {
      if (initial) {
        placements = initial.placements;
        conflicts.set(initial.conflicts);
      }
      if (!isCurrent(room)) return;
      const kept = keepRoomDrafts({
        documentId,
        drafts: host.drafts,
        connection: room.connection,
        lifecycle: host.lifecycle,
        restored: room.draft,
        choices,
        onKept: (result) => {
          if (!isCurrent(room) || kept !== keeper) return;
          report.kept(result);
          if (conflicts.get().length) room.draftError.set(result.ok ? null : NO_STORAGE);
        },
      });
      keeper = kept;
      if (conflicts.get().length) await retry(room);
    },
    follow: (room: OpenedRoom, onRefused: (draft: RoomDraft) => void) =>
      followRefusal(
        room,
        () => {
          const draft =
            keeper?.capture() ??
            room.draft ??
            captureRoomDraft(room.connection, { confirmed: null });
          void keeper?.flush();
          return draft;
        },
        onRefused,
      ),
    retry,
    resolve: async (room: OpenedRoom | null, id: string, choice: MergeChoice) => {
      if (!room || !isCurrent(room) || room.pausing.get() || room.unreadable.get()) return;
      const leftover = conflicts.get().find((each) => each.id === id);
      if (!leftover || room.access === 'read-only') return;
      if (leftover.template) {
        if (choice === 'both') return;
        const result = await context.setTemplate(leftover.template[choice]);
        if (!result.ok) {
          if (isCurrent(room))
            stores.status.set({ ...stores.status.get(), save: 'error', error: result.error });
          return;
        }
      } else if (!settleBlock(context, room, { leftover, choice, placements })) return;
      if (!isCurrent(room)) return;
      conflicts.set(conflicts.get().filter((each) => each !== leftover));
      if (!conflicts.get().length) {
        placements = null;
        room.draftError.set(null);
      }
      await keeper?.flush();
    },
    stop,
    close: stop,
  };
}
