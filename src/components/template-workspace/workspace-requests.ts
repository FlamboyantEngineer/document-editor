// The requests the workspace's controls make through the host's template store, each on the open
// template as it is when it is made: save on the revision the draft was edited from, create, copy,
// remove, show a saved version and stage one as the draft. A save the store refuses as a conflict
// leaves the draft for the reader to reload or keep.

import type { SavedState, TemplateStoreAdapter, TemplateVersion } from '../../host/adapters.js';
import type { HostCall } from '../../host/host-result.js';
import type { TemplateFile } from '../../model/index.js';
import { isFailure, valueOf } from './template-requests.js';
import type { OpenTemplateActions } from './use-open-template.js';

/** A saved version shown read-only in place of the template being edited. */
export interface ViewedVersion {
  readonly version: TemplateVersion;
  readonly template: TemplateFile;
}

/** Why the last request failed: the store's message, or an id another template has. */
export type WorkspaceProblem =
  { kind: 'failed'; message: string } | { kind: 'id-taken'; id: string };

/** What the workspace shows and how it changes it. */
export interface WorkspaceCore {
  store: TemplateStoreAdapter;
  opened: OpenTemplateActions;
  setViewing: (viewing: ViewedVersion | null) => void;
  setConflict: (conflict: boolean) => void;
  setProblem: (problem: WorkspaceProblem | null) => void;
  /** Opens a stored template, or none; again for the same id, it drops the draft. */
  request: (
    templateId: string | null,
    options?: { announce?: boolean; store?: TemplateStoreAdapter },
  ) => void;
  beginNavigation: () => AbortSignal;
  relist: () => void;
  checkDraft: (draft: TemplateFile) => Promise<void>;
  onTemplateIdChange?: ((templateId: string | null) => void) | undefined;
  onRevisionChange?: ((revision: string | null) => void) | undefined;
}

/** Clears what the workspace said about the template before. */
export function clear(core: Pick<WorkspaceCore, 'setViewing' | 'setConflict' | 'setProblem'>) {
  core.setViewing(null);
  core.setConflict(false);
  core.setProblem(null);
}

interface Saved {
  readonly state: SavedState;
  readonly stored: TemplateFile;
  /** The draft when the save was asked for. */
  readonly before: TemplateFile | undefined;
}

// Puts a saved state under the template it saved and lists the templates again. A change made
// while the save was on its way stays in the draft, unsaved; the answer to a save of a template no
// longer open only lists them.
function settle(core: WorkspaceCore, saved: Saved, isCurrent: () => boolean) {
  core.relist();
  if (!isCurrent()) return;
  const { state, stored, before } = saved;
  core.opened.update(
    (open) =>
      open && { ...open, saved: state, stored, draft: open.draft === before ? stored : open.draft },
  );
  core.setConflict(false);
  core.setProblem(null);
}

export function report<E>(core: Pick<WorkspaceCore, 'setProblem'>, error: E) {
  core.setProblem({
    kind: 'failed',
    message: error instanceof Error ? error.message : String(error),
  });
}

// A version's template; a failed load is reported and rethrown while it is current, and null once
// the reader moved on.
async function versionTemplate<T>(
  core: WorkspaceCore,
  request: HostCall<{ template: T }>,
  isCurrent: () => boolean,
): Promise<T | null> {
  try {
    return (await reported(core, request, isCurrent)).template;
  } catch (error) {
    if (isCurrent()) throw error;
    return null;
  }
}

// The value of a store request; a failure is reported while its template is open, and rethrown.
async function reported<T>(
  core: WorkspaceCore,
  request: HostCall<T>,
  isCurrent = core.opened.tag(),
) {
  try {
    return await valueOf(request);
  } catch (error) {
    if (isCurrent()) report(core, error);
    throw error;
  }
}

// Stores a draft as a new template under its own id: the open one on its first save, or a copy,
// which it opens. Rejects when the store refuses.
async function create(core: WorkspaceCore, draft: TemplateFile, { copy }: { copy: boolean }) {
  const navigation = copy ? core.beginNavigation() : undefined;
  const sameTemplate = core.opened.tag();
  const isCurrent = () => !navigation?.aborted && sameTemplate();
  const before = core.opened.current()?.draft;
  try {
    await core.checkDraft(draft);
    const state = await valueOf(() => core.store.create(draft));
    if (copy) {
      core.relist();
      if (!isCurrent()) return;
      core.opened.replace({ store: core.store, saved: state, stored: draft, draft });
      clear(core);
      core.onTemplateIdChange?.(draft.id);
    } else {
      settle(core, { state, stored: draft, before }, isCurrent);
      if (isCurrent()) core.onTemplateIdChange?.(draft.id);
    }
  } catch (error) {
    if (isCurrent() && isFailure(error, 'conflict')) {
      core.setProblem({ kind: 'id-taken', id: draft.id });
    } else if (isCurrent()) report(core, error);
    throw error;
  }
}

// Saves a draft on a base revision; a conflict leaves it for the reader to reload or keep.
async function saveOn(core: WorkspaceCore, draft: TemplateFile, baseRevision: string) {
  const isCurrent = core.opened.tag();
  try {
    await core.checkDraft(draft);
    const state = await valueOf(() => core.store.save(draft.id, { template: draft, baseRevision }));
    settle(core, { state, stored: draft, before: draft }, isCurrent);
  } catch (error) {
    if (isCurrent() && isFailure(error, 'conflict')) core.setConflict(true);
    else if (isCurrent()) report(core, error);
    throw error;
  }
}

// Shows a saved version of the open template, or the template again with null; of these requests
// only the latest one's answer applies.
export async function showVersion(
  core: Omit<WorkspaceCore, 'request'>,
  version: TemplateVersion | null,
  isCurrent: () => boolean,
) {
  if (!isCurrent()) return;
  const open = core.opened.current();
  if (!open || !version) {
    core.setProblem(null);
    core.setViewing(null);
    core.onRevisionChange?.(null);
    return;
  }
  const sameTemplate = core.opened.tag();
  const canShow = () => isCurrent() && sameTemplate();
  try {
    const { template } = await valueOf(() =>
      core.store.load(open.draft.id, { revision: version.revision }),
    );
    if (!canShow()) return;
    core.setProblem(null);
    core.setViewing({ version, template });
    core.onRevisionChange?.(version.revision);
  } catch (error) {
    if (canShow()) report(core, error);
  }
}

/** The requests the workspace's controls make, on the open template as it is when each is made. */
export function workspaceRequests(core: WorkspaceCore) {
  const { opened, store } = core;
  return {
    /** Saves the draft, creating the template on its first save; rejects when the store refuses. */
    save: async () => {
      const open = opened.current();
      if (!open) return;
      if (open.saved === null) await create(core, open.draft, { copy: false });
      else await saveOn(core, open.draft, open.saved.revision);
    },
    /** Stores the draft, as the copy gives it, as a new template, and opens it. */
    saveAs: async (copy: Partial<TemplateFile> & { id: string; name: string }) => {
      const open = opened.current();
      if (open) await create(core, { ...open.draft, ...copy }, { copy: true });
    },
    /** Removes the open template from the store. */
    remove: async () => {
      const open = opened.current();
      if (!open) return;
      const navigation = core.beginNavigation();
      const sameTemplate = opened.tag();
      const isCurrent = () => !navigation.aborted && sameTemplate();
      const removed = await reported(core, () => store.remove(open.draft.id), isCurrent).then(
        () => true,
        () => false,
      );
      if (!removed) return;
      core.relist();
      if (!isCurrent()) return;
      opened.replace(null);
      clear(core);
      core.onTemplateIdChange?.(null);
    },
    view: (version: TemplateVersion | null) => {
      const navigation = core.beginNavigation();
      return showVersion(core, version, () => !navigation.aborted);
    },
    /**
     * Stages a version's settings as the draft, unsaved, so Save stores them as the template's
     * newest revision.
     */
    restore: async (revision: string) => {
      const id = opened.current()?.draft.id;
      if (id === undefined) return;
      const navigation = core.beginNavigation();
      const sameTemplate = opened.tag();
      const isCurrent = () => !navigation.aborted && sameTemplate();
      const template = await versionTemplate(core, () => store.load(id, { revision }), isCurrent);
      if (!template || !isCurrent()) return;
      opened.update((open) => open && { ...open, draft: { ...template, id } });
      clear(core);
      core.onRevisionChange?.(null);
    },
    /** Drops the draft and opens the template as stored now. */
    reload: () => core.request(opened.current()?.draft.id ?? null, { store }),
    /** Saves the draft over the template as stored now. */
    overwrite: async () => {
      const draft = opened.current()?.draft;
      if (!draft) return;
      const isCurrent = opened.tag();
      const latest = await reported(core, () => store.load(draft.id));
      if (isCurrent()) await saveOn(core, draft, latest.revision);
    },
  };
}
