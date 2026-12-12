// A document's named versions and history beside its session: the versions the host keeps, listed
// and followed, saving the session's document as a named version, renaming one, opening one to
// read with the template it pins, and restoring one as the document's content (D26, D14).

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import type {
  DocumentVersion,
  EditorHost,
  HostError,
  HostResult,
  IdentityAdapter,
  VersionStoreAdapter,
} from '../host/adapters.js';
import type { EditorCapabilities } from '../host/capabilities.js';
import type { CommentStoreAdapter, CommentThread } from '../host/comment-adapters.js';
import { hostResult } from '../host/host-result.js';
import type { DocumentFile } from '../model/format/document-format.js';
import type { TemplateFile, TemplatePin } from '../model/format/template-format.js';
import { createDocumentSchema } from '../model/schema/document-schema.js';
import { isFunction } from '../utils/value-guards.js';
import type {
  DocumentSession,
  SessionStateContext,
  SessionStateUpdate,
} from './document-session.js';
import { failure } from './open-document.js';
import { openVersion } from './open-version.js';
import { prepareVersion } from './prepare-version.js';
import { createValueStore, type ValueStore } from './value-store.js';
import { groupVersions, type VersionGroup } from './version-groups.js';
import { restoreVersion } from './version-restore.js';

/** A version about to be saved: its content and name, which a `beforeVersion` hook may change. */
export interface NewVersion {
  content: DocumentFile;
  label: string | null;
}

/** The document's versions as the host lists them. */
export interface VersionList {
  status: 'loading' | 'ready' | 'failed';
  /** Newest first; the first is the document's current saved state. */
  versions: readonly DocumentVersion[];
  /** The versions grouped for the history (`groupVersions`). */
  groups: readonly VersionGroup[];
  error: HostError | null;
}

/** A version opened to read: its content, read-only, with the template it pins. */
export interface OpenedVersion {
  version: DocumentVersion;
  /** Captured discussion, or null when the host keeps content-only history. */
  threads: readonly CommentThread[] | null;
  /** A provider-compatible store of captured threads; every write is denied. */
  comments: CommentStoreAdapter;
  /** An editor state of the version's content, made as the session makes its own. */
  state: EditorState;
  /** The template the version pins, at the revision it pins, resolved. */
  template: TemplateFile;
  pin: TemplatePin | null;
}

/** A historical view: a version shown in place of the document, until the reader returns. */
export interface HistoricalView<R> {
  version: OpenedVersion;
  /** The older version the view compares it with, or null. */
  previous: OpenedVersion | null;
  /** What the reader had before the view, given back on return: such as mode, markup and comments. */
  returnTo: R;
}

export interface DocumentVersionsOptions {
  host: EditorHost;
  /** The open document whose versions these are. */
  session: DocumentSession;
  /** Makes a version's editor state. Defaults to the document's editing plugins. */
  createState?: ((doc: ProseMirrorNode, context: SessionStateContext) => EditorState) | undefined;
  /** Runs before a named version is saved: returns the version to save, or null to save none. */
  beforeVersion?:
    ((version: NewVersion) => NewVersion | null | Promise<NewVersion | null>) | undefined;
}

/** A document's versions (DOCE-VERSIONS-4, DOCE-VERSIONS-5). */
export interface DocumentVersions<R> {
  /** The session whose document's versions these are. */
  readonly session: DocumentSession;
  /** Names the people in captured discussions. */
  readonly identity: IdentityAdapter;
  readonly list: ValueStore<VersionList>;
  /** The historical view shown, or null while the document is. */
  readonly view: ValueStore<HistoricalView<R> | null>;
  /** Lists the versions again. */
  refreshVersions(): Promise<void>;
  /** Keeps the document's changes, then saves its content as a version named `label`. */
  saveVersion(label: string | null): Promise<HostResult<DocumentVersion>>;
  /** Names a version, or takes its name away with null. */
  renameVersion(revision: string, label: string | null): Promise<HostResult<DocumentVersion>>;
  /**
   * Shows a version in place of the document, compared with an older one when given; a version
   * read after a later call, or after a return, is not shown.
   */
  viewVersion(
    revision: string,
    options: { returnTo: R; compareWith?: string | null | undefined },
  ): Promise<HostResult<HistoricalView<R>>>;
  /** Commits the editor state of the version shown, such as a new selection: the view's `onStateChange`. */
  updateView: (update: SessionStateUpdate) => void;
  /**
   * Ends the historical view, and any version still being read, giving back what the reader had
   * before it; null when none shows.
   */
  returnFromView(): R | null;
  /**
   * Makes a version's content and template the document's: through the host's own restore in
   * store mode as a new save or through its authoritative room service; without that route, as
   * an edit the reader may undo.
   */
  restoreVersion(revision: string): Promise<HostResult<DocumentVersion>>;
  /** Stops following the host's versions and releases any historical view. */
  close(): void;
}

const unsupported = (what: string) => failure('unavailable', `The host cannot ${what} versions.`);

const denied = (what: string): Extract<HostResult<never>, { ok: false }> => ({
  ok: false,
  error: failure('denied', `The reader may not ${what} versions.`),
});

const findVersion = (list: VersionList, revision: string) =>
  list.versions.find((version) => version.revision === revision);

// Follow the host only while the open document grants history access.
function followVersionList(
  store: VersionStoreAdapter | undefined,
  { documentId, document }: DocumentSession,
  leave: () => void,
) {
  const empty: VersionList = { status: 'loading', versions: [], groups: [], error: null };
  const list = createValueStore<VersionList>(empty);
  const controller = new AbortController();
  let requested = 0;
  const refresh = async () => {
    if (controller.signal.aborted || !document.get()?.capabilities.history) return;
    const request = ++requested;
    if (!store) {
      list.set({ ...empty, status: 'failed', error: unsupported('list') });
      return;
    }
    const response = await hostResult(() => store.list(documentId, { signal: controller.signal }));
    if (controller.signal.aborted || request !== requested) return;
    if (!response.ok) {
      const previous = response.error.kind === 'denied' ? empty : list.get();
      list.set({ ...previous, status: 'failed', error: response.error });
      return;
    }
    const versions = response.value;
    list.set({ status: 'ready', versions, groups: groupVersions(versions), error: null });
  };

  let granted: boolean | undefined;
  let unsubscribe: (() => void) | undefined;
  const follow = () => {
    const next = document.get()?.capabilities.history;
    if (controller.signal.aborted || next === granted) return;
    granted = next;
    // Even if access returns before a pending listing finishes, discard its stale result.
    ++requested;
    unsubscribe?.();
    unsubscribe = undefined;
    if (!granted) {
      list.set(
        granted === false ? { ...empty, status: 'failed', error: denied('list').error } : empty,
      );
      leave();
      return;
    }
    list.set(empty);
    unsubscribe = store?.subscribe?.(documentId, () => void refresh());
    void refresh();
  };
  const stopFollowing = document.subscribe(follow);
  follow();
  const stop = () => {
    controller.abort();
    stopFollowing();
    unsubscribe?.();
    unsubscribe = undefined;
  };
  return { list, refresh, stop };
}

type ViewParts<R> = Pick<
  DocumentVersions<R>,
  'view' | 'viewVersion' | 'updateView' | 'returnFromView'
>;

// The historical view: versions opened by `open`, shown until the reader returns.
function createHistoricalView<R>(
  open: (revision: string, signal?: AbortSignal) => Promise<HostResult<OpenedVersion>>,
  session: Pick<DocumentSession, 'suspend' | 'resume' | 'document'>,
): ViewParts<R> {
  const view = createValueStore<HistoricalView<R> | null>(null);
  // A request owns the suspension until a later view replaces it or the reader returns.
  let active: AbortController | null = null;
  const returnFromView = () => {
    const shown = view.get();
    if (active) {
      active.abort();
      active = null;
      view.set(null);
      void session.resume();
    }
    return shown?.returnTo ?? null;
  };
  return {
    view,
    returnFromView,
    viewVersion: async (revision, { returnTo, compareWith = null }) => {
      if (!session.document.get()?.capabilities.history) return denied('open');
      active?.abort();
      const request = new AbortController();
      active = request;
      const opened = await hostResult<HistoricalView<R>>(async () => {
        await session.suspend();
        const [version, previous] = await Promise.all([
          open(revision, request.signal),
          compareWith === null ? null : open(compareWith, request.signal),
        ]);
        if (!version.ok) return version;
        if (previous && !previous.ok) return previous;
        return {
          ok: true,
          value: {
            version: version.value,
            previous: previous?.value ?? null,
            returnTo: view.get()?.returnTo ?? returnTo,
          },
        };
      });
      if (active === request) {
        if (opened.ok) view.set(opened.value);
        else if (!view.get()) returnFromView();
      }
      return opened;
    },
    updateView: (update) => {
      const shown = view.get();
      if (!shown) return;
      const state = isFunction(update) ? update(shown.version.state) : update;
      if (!state.doc.eq(shown.version.state.doc)) return;
      view.set({ ...shown, version: { ...shown.version, state } });
    },
  };
}

/** Follows a document's versions beside its session (DOCE-VERSIONS-4.1). */
export function createDocumentVersions<R>(options: DocumentVersionsOptions): DocumentVersions<R> {
  const { host, session } = options;
  const { documentId } = session;
  const store = host.versions;
  // Versions are read with the session's schema, so a restored version's nodes are the document's.
  const schemaOf = () => session.document.get()?.state.schema ?? createDocumentSchema();
  // What the reader may do, as the session's live capabilities say; nothing until it loads.
  const may = (capability: keyof EditorCapabilities) =>
    session.document.get()?.capabilities[capability] ?? false;
  const open = async (
    revision: string,
    signal?: AbortSignal,
  ): Promise<HostResult<OpenedVersion>> => {
    const version = findVersion(list.get(), revision);
    if (!may('history')) return denied('open');
    if (!store) return { ok: false, error: unsupported('open') };
    if (!version) return { ok: false, error: failure('not-found') };
    const opened = await hostResult(() =>
      openVersion({ ...options, schema: schemaOf(), store }, version, signal),
    );
    return may('history') ? opened : denied('open');
  };
  const history = createHistoricalView<R>(open, session);
  const { list, refresh, stop } = followVersionList(store, session, history.returnFromView);
  return {
    session,
    identity: host.identity,
    list,
    ...history,
    refreshVersions: refresh,
    saveVersion: (label) =>
      hostResult(async () => {
        if (!may('saveVersion')) return denied('save');
        if (!store?.create) return { ok: false, error: unsupported('save') };
        const made = await prepareVersion(options, label);
        if (!made.ok) return made;
        if (!made.value) return { ok: false, error: failure('denied', 'No version was saved.') };
        if (!may('saveVersion')) return denied('save');
        const saved = await store.create(documentId, made.value);
        if (saved.ok) await refresh();
        return saved;
      }),
    renameVersion: (revision, label) =>
      hostResult(async () => {
        if (!may('saveVersion')) return denied('rename');
        if (!store?.rename) return { ok: false, error: unsupported('rename') };
        const renamed = await store.rename(documentId, revision, label);
        if (renamed.ok) await refresh();
        return renamed;
      }),
    restoreVersion: (revision) =>
      hostResult(async () => {
        if (!may('edit')) return denied('restore');
        const opened = await open(revision);
        if (!opened.ok) return opened;
        // Restoring writes to the live document, so a session a view stepped away from joins again.
        if (!(await session.resume())) return { ok: false, error: failure('unavailable') };
        const error = await restoreVersion({ host, session }, opened.value);
        return error ? { ok: false, error } : { ok: true, value: opened.value.version };
      }),
    close: () => {
      stop();
      history.returnFromView();
    },
  };
}
