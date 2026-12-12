// A store-mode session: the document loaded from the host's document store and saved back to it,
// against the revision it was edited from. It never loads the realtime library (D27).

import type { Node as ProseMirrorNode, Schema } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { createDocumentEditing } from '../engine/document-editing.js';
import { withElementIds } from '../engine/element-ids.js';
import { isRemoteTransaction } from '../engine/transaction-kind.js';
import type { HostResult } from '../host/adapters.js';
import { resolveEditingMode } from '../host/capabilities.js';
import { hostResult } from '../host/host-result.js';
import type { TemplateFile } from '../model/format/template-format.js';
import { createDocumentSchema } from '../model/schema/document-schema.js';
import type {
  DocumentSession,
  DocumentSessionOptions,
  RoomReloadNotice,
  SessionConnection,
  SessionDocument,
  SessionStateContext,
} from './document-session.js';
import { createSessionDrafts } from './drafts.js';
import type { MergeConflict } from './merge.js';
import {
  failure,
  openCurrentDocument,
  type OpenedDocument,
  openStoredDocument,
  readStored,
  samePin,
} from './open-document.js';
import { createPendingEdits } from './pending-edits.js';
import { followSession, withCapabilities } from './session-follow.js';
import type { SessionStatus } from './status.js';
import { createStoreRefresh } from './store-refresh.js';
import { commitState, createStoreSaving, storeBaseline } from './store-saving.js';
import { changeTemplate } from './template-change.js';
import { createValueStore } from './value-store.js';

const DEFAULT_AUTOSAVE_DELAY = 1000;
const DEFAULT_DRAFT_DELAY = 300;

/**
 * The editor state the session makes by default: the document's editing plugins, and in room mode
 * the room's, with the room's undo in place of the editor's history.
 */
export const defaultState =
  (schema: Schema) => (doc: ProseMirrorNode, context: SessionStateContext) => {
    const { room } = context;
    const editing = createDocumentEditing(
      schema,
      room ? { ...context, history: false, isRemote: isRemoteTransaction } : context,
    );
    return EditorState.create({ doc, plugins: [...editing, ...(room?.plugins ?? [])] });
  };

// The loaded document, read for the editor, or why it cannot be. The editor's document has every
// element identified before its state exists (DOCE-SESSION-1.7), so identifying it is no change; the
// document as stored stays the baseline a merge reads.
function readOpened(
  opened: OpenedDocument,
  options: DocumentSessionOptions & { schema: Schema; context: SessionStateContext },
): HostResult<{ shown: SessionDocument; stored: ProseMirrorNode }> {
  const read = readStored(opened.stored.content, options.schema);
  if (!read.ok) return read;
  const create = options.createState ?? defaultState(options.schema);
  const { template } = opened.template;
  const shown: SessionDocument = {
    state: create(withElementIds(read.value.doc), options.context),
    template,
    pin: opened.stored.content.template ?? null,
    templateUpdate: null,
    capabilities: opened.capabilities,
    editingMode: resolveEditingMode(opened.capabilities),
  };
  return { ok: true, value: { shown, stored: read.value.doc } };
}

/** The stores a session keeps, and what its editor state reads from them. */
export function createSessionStores(
  options: Pick<DocumentSessionOptions, 'host'>,
  load: SessionStatus['load'] = 'loading',
) {
  const status = createValueStore<SessionStatus>({
    load,
    save: 'idle',
    error: null,
    dirty: false,
    draft: null,
  });
  const document = createValueStore<SessionDocument | null>(null);
  const conflicts = createValueStore<readonly MergeConflict[]>([]);
  const connection = createValueStore<SessionConnection | null>(null);
  const lastReload = createValueStore<RoomReloadNotice | null>(null);
  // The template a state is made in reads the loaded one until the document shows.
  let loaded: TemplateFile | null = null;
  const context: SessionStateContext = {
    template: () => {
      const template = loaded ?? document.get()?.template;
      if (!template) throw new Error('The session has no template yet.');
      return template;
    },
    author: () => options.host.identity.currentPerson().id,
  };
  const pending = createPendingEdits();
  // The document as the editor shows it, with the edits it holds back committed.
  const current = () => {
    pending.commit();
    const shown = document.get();
    return shown ? { doc: shown.state.doc, pin: shown.pin } : null;
  };
  const withTemplate = <T>(template: TemplateFile, build: () => T): T => {
    const previous = loaded;
    loaded = template;
    try {
      return build();
    } finally {
      loaded = previous;
    }
  };
  return {
    status,
    document,
    conflicts,
    connection,
    lastReload,
    context,
    current,
    withTemplate,
    pending,
  };
}

export type SessionStores = ReturnType<typeof createSessionStores>;
type StoreSaving = ReturnType<typeof createStoreSaving>;

// What a session takes in and keeps beside saving: other writers' saves (DOCE-SESSION-4, 7) and its
// drafts (DOCE-SESSION-6).
function sessionParts(
  options: DocumentSessionOptions & { schema: Schema },
  stores: SessionStores,
  parts: {
    signal: AbortSignal;
    saving: () => StoreSaving | null;
    followTemplate: ReturnType<typeof followSession>['followTemplate'];
  },
) {
  const { schema } = options;
  const { signal, saving } = parts;
  const createState = (doc: ProseMirrorNode) =>
    (options.createState ?? defaultState(schema))(doc, stores.context);
  const drafts = createSessionDrafts({
    ...options,
    ...stores,
    delay: options.draftDelay ?? DEFAULT_DRAFT_DELAY,
    applyDraft: async ({ doc, pin, current, commit }) => {
      const shown = stores.document.get();
      if (!shown || signal.aborted || !current()) return false;
      if (samePin(shown.pin, pin)) {
        stores.document.set({ ...shown, state: createState(doc) }, commit);
        return true;
      }
      const changed = await changeTemplate(
        {
          host: options.host,
          signal,
          isCurrent: current,
          commit: {
            allowed: current,
            changed: commit,
            apply: (template) => stores.withTemplate(template, () => createState(doc)),
          },
        },
        stores,
        pin,
      );
      if (!changed.ok) return false;
      parts.followTemplate(pin, changed.value.saved);
      return true;
    },
    saving,
  });
  const refresh = createStoreRefresh({
    ...options,
    ...stores,
    schema,
    signal,
    saving,
    followTemplate: parts.followTemplate,
  });
  return { drafts, refresh };
}

interface StoreLoad {
  signal: AbortSignal;
  drafts: ReturnType<typeof createSessionDrafts>;
  refresh: ReturnType<typeof createStoreRefresh>;
  follow: ReturnType<typeof followSession>;
  setSaving: (saver: StoreSaving) => void;
}

// Loads the document; `ready` never rejects: what throws reads as an unavailable host
// (DOCE-SESSION-1.2).
async function loadStore(...args: Parameters<typeof openStore>): Promise<boolean> {
  const [, { status }, { signal }] = args;
  const loaded = await hostResult(async () => ({ ok: true, value: await openStore(...args) }));
  if (loaded.ok) return loaded.value;
  if (!signal.aborted) status.set({ ...status.get(), load: 'failed', error: loaded.error });
  return false;
}

async function openStore(
  options: DocumentSessionOptions & { schema: Schema },
  stores: SessionStores,
  { drafts, refresh, follow, signal, setSaving }: StoreLoad,
): Promise<boolean> {
  const { host, documentId } = options;
  const { status, document, context } = stores;
  const opened = await openCurrentDocument(
    () => openStoredDocument(host, documentId, signal),
    refresh.hasNewer,
    drafts.load,
  );
  if (signal.aborted) return false;
  const read = opened.ok
    ? stores.withTemplate(opened.value.template.template, () =>
        readOpened(opened.value, { ...options, context }),
      )
    : opened;
  if (!read.ok || !opened.ok) {
    status.set({ ...status.get(), load: 'failed', error: read.ok ? null : read.error });
    return false;
  }
  setSaving(
    createStoreSaving(
      {
        host,
        documentId,
        ...stores,
        autosaveDelay: options.autosaveDelay ?? DEFAULT_AUTOSAVE_DELAY,
        onConflict: refresh.onConflict,
      },
      storeBaseline(read.value.stored, opened.value.stored),
    ),
  );
  document.set(withCapabilities(read.value.shown, follow.granted(opened.value.capabilities)));
  follow.followTemplate(read.value.shown.pin, opened.value.template.saved);
  if (refresh.hasNewer(opened.value.stored.sequence)) await refresh.takeLatest();
  if (signal.aborted) return false;
  status.set({ ...status.get(), load: 'ready' });
  return true;
}

/** Opens a document from the host's document store (DOCE-SESSION-1, DOCE-SESSION-2). */
export function createStoreSession(options: DocumentSessionOptions): DocumentSession {
  const { host, documentId } = options;
  const schema = options.schema ?? createDocumentSchema();
  const controller = new AbortController();
  const stores = createSessionStores(options);
  const { status, document, conflicts } = stores;
  let saving: StoreSaving | null = null;
  const { drafts, refresh } = sessionParts({ ...options, schema }, stores, {
    signal: controller.signal,
    saving: () => saving,
    followTemplate: (pin, saved) => follow.followTemplate(pin, saved),
  });
  const follow = followSession({ host, documentId, document, onLeave: () => void saving?.flush() });

  const stopRefresh = refresh.follow();

  const close = () => {
    drafts.close();
    controller.abort();
    stopRefresh();
    saving?.close();
    follow.stop();
  };

  const session: DocumentSession = {
    documentId,
    mode: 'store',
    get author() {
      return options.host.identity.currentPerson().id;
    },
    status,
    document,
    conflicts,
    connection: stores.connection,
    lastReload: stores.lastReload,
    ready: controller.signal.aborted
      ? Promise.resolve(false)
      : loadStore({ ...options, schema }, stores, {
          drafts,
          refresh,
          follow,
          signal: controller.signal,
          setSaving: (saver) => {
            saving = saver;
          },
        }),
    update: (update) => commitState({ document, saving }, update),
    setTemplate: async (requestedPin) => {
      const { signal } = controller;
      if (signal.aborted)
        return { ok: false, error: failure('unavailable', 'The session was closed.') };
      if (!document.get())
        return { ok: false, error: failure('unavailable', 'The document is not loaded.') };
      const allowed = () => document.get()?.capabilities.edit === true;
      if (!allowed())
        return { ok: false, error: failure('denied', 'The reader may not change the template.') };
      const pin = requestedPin ? { ...requestedPin } : null;
      const commit = { allowed, changed: saving?.changed };
      const changed = await changeTemplate({ host, signal, commit }, stores, pin);
      if (!changed.ok) return changed;
      if (samePin(document.get()?.pin ?? null, pin))
        follow.followTemplate(pin, changed.value.saved);
      return { ok: true, value: null };
    },
    ...drafts.members,
    save: () => saving?.save() ?? Promise.resolve(true),
    flush: () => saving?.flush() ?? Promise.resolve(true),
    suspend: () => session.flush().then(() => undefined),
    resume: () => Promise.resolve(!controller.signal.aborted),
    resolveConflict: (id, choice) => Promise.resolve(refresh.resolve(id, choice)),
    hasUnsavedChanges: () => saving?.hasUnsavedChanges() ?? false,
    holdPendingEdits: stores.pending.hold,
    close,
  };
  return session;
}
