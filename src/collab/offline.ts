// Room mode offline: the shared document's state, the changes the room has not confirmed and the
// last state it confirmed all of, kept through the host's drafts adapter so the editor opens and
// edits with no connection and sends what it kept once connected again (D25).

import { applyUpdate, Doc, encodeStateAsUpdate, mergeUpdates } from '@y/y';
import type { EditorState, Transaction } from 'prosemirror-state';
import { createElementId } from '../engine/element-ids.js';
import { replaceDocumentContent } from '../engine/replace-document-content.js';
import type { HostResult } from '../host/adapters.js';
import type {
  DocumentDraft,
  DraftsAdapter,
  LifecycleAdapter,
  RoomConnection,
  RoomOrigin,
} from '../host/session-adapters.js';
import type { DocumentFile } from '../model/format/document-format.js';
import { readDocumentFile } from '../model/format/document-format-convert.js';
import { writeDocumentFile } from '../model/format/document-format-write.js';
import type { TemplateFile, TemplatePin } from '../model/format/template-format.js';
import { accessDrafts } from '../session/draft-access.js';
import { type MergeConflict, mergeDocuments } from '../session/merge.js';
import { resolveMergeConflict } from '../session/merge-conflicts.js';
import { samePin } from '../session/open-document.js';
import { createTrailingTimer } from '../utils/trailing-timer.js';
import { isString } from '../utils/value-guards.js';
import { readRoomDocument, type RoomReadOptions } from './convert.js';
import { CONTENT_TYPE, readContent } from './delta.js';
import { diffNodes } from './diff.js';
import { applyDocumentChange } from './flow-settle.js';
import { resolveRoomScope } from './room-scope.js';
import { getRoomSync } from './sync.js';
import { tablesOf } from './table-diff.js';

/** A room-mode draft as the adapter keeps it. */
export type RoomDraft = Extract<DocumentDraft, { mode: 'room' }>;

// Where a collaboration-tools room keeps its own metadata, the room's generation among it
// (docs/collaboration.md).
const ROOM_META_TYPE = '__room';
const GENERATION_KEY = 'generation';

/** The generation of the room a shared document was synced from, or null for none. */
export function readRoomGeneration(doc: Doc): string | null {
  const value: unknown = doc.get(ROOM_META_TYPE).getAttr(GENERATION_KEY);
  return isString(value) && value !== '' ? value : null;
}

/** Whether Yjs holds updates it could not integrate yet (DOCE-COLLAB-4.6). */
function hasPending(doc: Doc): boolean {
  return doc.store.pendingStructs !== null || doc.store.pendingDs !== null;
}

/**
 * Applies a draft's cached state to a new shared document, before the connection starts: one
 * complete update, so Yjs integrates it whole, then checked for anything it left pending (the Yjs
 * pending behaviour, DOCE-COLLAB-4.6). The draft's unconfirmed changes are already in its state;
 * hand them to the connection (`unconfirmedUpdates`) so it sends them again, one by one. Returns false when the
 * state could not be integrated whole.
 */
export function restoreRoomDraft(doc: Doc, draft: RoomDraft, origin?: RoomOrigin): boolean {
  // Copied into buffers of their own, as Yjs merges them.
  const updates = [draft.state, ...draft.unconfirmed].flatMap((update) =>
    update.length > 0 ? [new Uint8Array(update)] : [],
  );
  // Merged, the updates are one complete update in causal order, whatever order they hold.
  applyUpdate(doc, mergeUpdates(updates), origin);
  if (hasPending(doc)) applyUpdate(doc, encodeStateAsUpdate(doc), origin);
  return !hasPending(doc);
}

/** What keeps a room document's drafts. */
export interface RoomDraftsOptions {
  documentId: string;
  /** With no adapter, keeps only the confirmed baseline in memory for reconnect. */
  drafts?: DraftsAdapter | undefined;
  /** Current unresolved changes, kept atomically with the room state. */
  choices?: () => Pick<RoomDraft, 'conflicts' | 'placements'>;
  connection: RoomConnection<Doc>;
  /** Keeps the draft at once when the page is hidden or left. */
  lifecycle?: LifecycleAdapter | undefined;
  /** The draft the document was restored from, whose confirmed state stands until a newer one. */
  restored?: RoomDraft | null | undefined;
  /** How long after the last change the draft is kept, in milliseconds. Defaults to 1000. */
  delay?: number | undefined;
  now?: (() => Date) | undefined;
  /** Told whether the adapter kept each draft. */
  onKept?: ((result: HostResult<null>) => void) | undefined;
}

/** Keeps a room document's draft until stopped, when it keeps the one still waiting. */
export interface RoomDrafts {
  /** The draft of the document as it is now (`captureRoomDraft`). */
  capture(): RoomDraft;
  /** Keeps the draft now, and resolves once the adapter has it. */
  flush(): Promise<void>;
  stop(): void;
}

const DEFAULT_DELAY = 1000;

/**
 * The draft of a room's document as it is now: its state, the changes the room has not confirmed
 * and the last state the room confirmed all of, which is the state now when nothing is unconfirmed
 * and `confirmed`, an earlier one, otherwise.
 */
export function captureRoomDraft(
  connection: RoomConnection<Doc>,
  { confirmed, now = () => new Date() }: { confirmed: Uint8Array | null; now?: () => Date },
): RoomDraft {
  const { doc } = connection;
  const state = encodeStateAsUpdate(doc);
  const unconfirmed = connection.getUnconfirmedUpdates().map((update) => new Uint8Array(update));
  const status = connection.getState();
  const settled = unconfirmed.length === 0 && !status.hasUnconfirmedChanges;
  const draft: RoomDraft = {
    mode: 'room',
    version: 2,
    generation: readRoomGeneration(doc),
    state,
    unconfirmed,
    confirmed: settled ? state : confirmed && new Uint8Array(confirmed),
    savedAt: now().toISOString(),
  };
  if (status.access !== 'pending') draft.access = status.access;
  return draft;
}

/**
 * Keeps a room document's draft through the drafts adapter after each change, local or remote, and
 * whenever the room confirms the local changes: the state, the unconfirmed changes and the last
 * state the room confirmed all of, for the room's generation (DOCE-SESSION-6.7). That last state is
 * taken when a draft is kept with nothing unconfirmed, and when the connection is lost so.
 */
export function keepRoomDrafts(options: RoomDraftsOptions): RoomDrafts {
  const { documentId, drafts, connection } = options;
  const storage = drafts && accessDrafts(drafts, documentId);
  let access = options.restored?.access;
  const role = connection.getState().access;
  if (role !== 'pending') access = role;
  const { doc } = connection;
  const now = options.now ?? (() => new Date());
  const delay = options.delay ?? DEFAULT_DELAY;
  let confirmed: Uint8Array | null = options.restored?.confirmed
    ? new Uint8Array(options.restored.confirmed)
    : null;
  let unconfirmedBefore = connection.getState().hasUnconfirmedChanges;
  let connectedBefore = connection.getState().status === 'connected';
  let stopped = false;
  let failed = false;

  const capture = (): RoomDraft => {
    const draft = captureRoomDraft(connection, { confirmed, now });
    // Keep the last acknowledged bytes even if the host transfers the returned snapshot.
    if (draft.confirmed === draft.state) confirmed = draft.state.slice();
    if (access) draft.access = access;
    return options.choices ? { ...draft, ...structuredClone(options.choices()) } : draft;
  };
  const keep = () => {
    timer.cancel();
    if (stopped || !storage) return Promise.resolve();
    return storage.put(capture()).then((result) => {
      failed = !result.ok;
      options.onKept?.(result);
    });
  };
  const timer = createTrailingTimer(delay, () => void keep());
  const schedule = () => {
    if (!stopped && storage) timer.schedule();
  };

  const onUpdate = () => schedule();
  doc.on('update', onUpdate);
  // What the document holds already, such as changes made before keeping started.
  schedule();
  const stopState = connection.subscribe((state) => {
    if (state.access !== 'pending' && access !== state.access) {
      access = state.access;
      schedule();
    }
    // The room confirmed every local change: the next draft kept takes that state as its base.
    if (unconfirmedBefore && !state.hasUnconfirmedChanges) schedule();
    // The connection is lost with every change confirmed: what the document holds now is the
    // base, taken at once, since the reader may edit offline before the draft is kept. Taking it
    // at each confirmation would read the whole document for every keystroke the room echoes.
    const connected = state.status === 'connected';
    if (connectedBefore && !connected && !state.hasUnconfirmedChanges) {
      confirmed = encodeStateAsUpdate(doc);
    }
    connectedBefore = connected;
    unconfirmedBefore = state.hasUnconfirmedChanges;
  });
  const stopLifecycle = options.lifecycle?.subscribe((event) => {
    if (event === 'hidden' || event === 'leaving') void keep();
  });

  return {
    capture,
    flush: keep,
    stop: () => {
      // A draft still waiting to be kept holds changes no draft has, and nothing keeps it later.
      if (failed || timer.isPending()) void keep();
      stopped = true;
      timer.cancel();
      doc.off('update', onUpdate);
      stopState();
      stopLifecycle?.();
    },
  };
}

/** What a room draft's merge into a new generation's document gives. */
export interface RoomDraftMerge {
  /** Change to the new generation's pin. Null chooses the base, omission leaves the pin alone. */
  pin?: TemplatePin | null;
  /** The change that takes the draft's offline edits into the document, or null for none. */
  transaction: Transaction | null;
  /**
   * The draft's blocks that could not be placed: blocks the new generation changed or removed too.
   * The document keeps the new generation's version; `mine` is the draft's, to report.
   */
  leftovers: readonly MergeConflict[];
}

type DraftReading = { content: DocumentFile; pin: TemplatePin | null | undefined };

function mergePin(
  base: DraftReading | null,
  mine: DraftReading,
  theirs: TemplatePin | null,
): Pick<RoomDraftMerge, 'pin' | 'leftovers'> {
  const pin = mine.pin;
  if (
    pin === undefined ||
    samePin(pin, theirs) ||
    (base?.pin !== undefined && samePin(pin, base.pin))
  )
    return { leftovers: [] };
  if (base?.pin !== undefined && samePin(base.pin, theirs)) return { pin, leftovers: [] };
  const template = { mine: pin, theirs };
  return { leftovers: [{ id: 'room:template', mine: null, theirs: null, template }] };
}

// A fixed section is supplied by its template. Merging independently generated covers
// as reader edits would combine both sets of blocks in a single positional section.
function editableChanges(draft: DraftReading, base: DocumentFile, source?: TemplateFile) {
  const mine = draft.content;
  if (!source || source.id !== draft.pin?.id) return mine;
  const fixed = new Set(
    source.sections
      ?.filter((each) => each.required && each.editable === false)
      .map((each) => each.name),
  );
  if (!fixed.size) return mine;
  const sections = mine.sections.flatMap((section) => {
    if (!section.name || !fixed.has(section.name)) return [section];
    return base.sections.filter((each) => each.name === section.name);
  });
  return { ...mine, sections };
}

const EMPTY_DOCUMENT: DocumentFile = { formatVersion: 1, sections: [] };

/**
 * Merges what a room draft holds beyond the last state the room confirmed into the document of a
 * room that started a new generation (DOCE-SESSION-6.9): a three-way merge by element id
 * (`mergeDocuments`) with the confirmed state as the base, the draft as mine and the new document
 * as theirs. A draft with no confirmed state merges from an empty base, so every block that differs
 * is a leftover. Blocks both changed keep the new generation's version and are reported.
 */
export function mergeRoomDraft(
  state: EditorState,
  draft: RoomDraft,
  options: RoomReadOptions & {
    /** The new generation's template. By default the bound room supplies it. */
    pin?: TemplatePin | null;
    /** The local template, to exclude its fixed sections while a competing pin is pending. */
    draftTemplate?: TemplateFile | undefined;
    /** Retains the merged locations of edited blocks the new generation deleted, for settlement. */
    onDeletedPlacements?: (content: DocumentFile) => void;
  },
): RoomDraftMerge {
  if (draft.unconfirmed.length === 0) return { transaction: null, leftovers: [] };
  options = { ...options, scope: options.scope ?? getRoomSync(state)?.scope };
  const mine = readDraftContent(draft, options);
  if (!mine) return { transaction: null, leftovers: [] };
  const base = draft.confirmed
    ? readDraftContent({ ...draft, state: draft.confirmed, unconfirmed: [] }, options)
    : null;
  const template = options.pin === undefined ? boundPin(state) : options.pin;
  const pin = mergePin(base, mine, template);
  const theirs = writeDocumentFile(state.doc, { template, fragmentRules: options.fragmentRules });
  const original = base?.content ?? EMPTY_DOCUMENT;
  const source = pin.leftovers.length ? options.draftTemplate : undefined;
  const merge = mergeDocuments({
    base: original,
    mine: editableChanges(mine, original, source),
    theirs,
  });
  const content = merge.conflicts.reduce(
    (merged, conflict) =>
      resolveMergeConflict(merged, conflict, { choice: 'theirs', newId: createElementId }),
    merge.content,
  );
  const read = readDocumentFile(content, options.schema, { unknown: 'keep' });
  const transaction = replaceDocumentContent(state, read.doc);
  if (options.onDeletedPlacements && merge.conflicts.some((each) => each.theirs === null))
    options.onDeletedPlacements(merge.content);
  return {
    ...pin,
    transaction: transaction.docChanged ? transaction : null,
    leftovers: [...merge.conflicts, ...pin.leftovers],
  };
}

/**
 * Sends a change the session made to a room's document, from `from` to `to`: through the editor
 * when one is bound, which sends its changes itself, or else written into the shared document as
 * one local change the connection sends, and which the editor takes once it binds.
 */
export function sendRoomDocument(doc: Doc, { from, to }: { from: EditorState; to: EditorState }) {
  if (getRoomSync(to)?.bound) return;
  const type = getRoomSync(to)?.type ?? doc.get(CONTENT_TYPE);
  const held = readContent(to.schema, type);
  const base = held && !held.eq(from.doc) ? held : from.doc;
  if (base.eq(to.doc)) return;
  const change = diffNodes(base, to.doc, { tables: tablesOf(type), shared: type });
  doc.transact(() => {
    applyDocumentChange(type, to.schema, change);
  });
}

function boundPin(state: EditorState) {
  const sync = getRoomSync(state);
  return sync
    ? (readRoomDocument(sync.doc, { schema: state.schema, scope: sync.scope })?.template ?? null)
    : null;
}

// Reads the draft from a temporary room, releasing its updates even if decoding fails.
function readDraftContent(draft: RoomDraft, options: RoomReadOptions) {
  const doc = new Doc();
  try {
    if (!restoreRoomDraft(doc, draft)) throw new Error('The cached room draft is incomplete.');
    const content = readRoomDocument(doc, options);
    if (!content) return null;
    const raw: unknown = resolveRoomScope(doc, options.scope).meta.getAttr('template');
    const pin = raw === null ? null : (content.template ?? undefined);
    return { content, pin };
  } finally {
    doc.destroy();
  }
}
