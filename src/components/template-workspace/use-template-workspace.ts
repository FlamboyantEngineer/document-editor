// The template workspace's state: the stored templates, the one open with its draft, a version
// shown in its place, whether a template is loading, and the requests that open, save, copy,
// remove and restore templates through the host's template store (`workspace-requests.ts`).

import { useEffect, useMemo, useRef, useState } from 'react';
import type { TemplateStoreAdapter, TemplateSummary } from '../../host/adapters.js';
import { UNAVAILABLE } from '../../host/host-result.js';
import {
  hasTemplateParentCycle,
  mergeTemplateFiles,
  type TemplateFile,
} from '../../model/index.js';
import { createSectionName } from '../template-editor/template-editor.js';
import { isChanged, loadInherited, validateWrite, valueOf } from './template-requests.js';
import { useOpenTemplate } from './use-open-template.js';
import { useTemplateCatalog } from './use-template-catalog.js';
import {
  clear,
  report,
  showVersion,
  type ViewedVersion,
  type WorkspaceCore,
  type WorkspaceProblem,
  workspaceRequests,
} from './workspace-requests.js';

export type { WorkspaceProblem } from './workspace-requests.js';

/** What the workspace's hook needs. */
interface TemplateWorkspaceOptions {
  readonly store: TemplateStoreAdapter;
  /** The template open at first, by id. */
  readonly defaultTemplateId?: string | null | undefined;
  /** The saved version of it shown at first, by revision. */
  readonly defaultRevision?: string | null | undefined;
  readonly onTemplateIdChange?: ((templateId: string | null) => void) | undefined;
  readonly onRevisionChange?: ((revision: string | null) => void) | undefined;
  readonly referenceTypes?: readonly { type: string }[] | undefined;
  /** Whether a template inherits nothing, not even the base template, such as a web-layout one. */
  readonly isRoot?: ((template: TemplateFile) => boolean) | undefined;
}

/** How a template is asked for: shown at a saved version, and whether the host hears of it. */
interface TemplateRequest {
  readonly store?: TemplateStoreAdapter;
  readonly announce?: boolean | undefined;
  readonly revision?: string | null | undefined;
}

// What the template shown inherits, refreshed when its parent or the saved view changes.
function useInherited(
  store: TemplateStoreAdapter,
  shown: TemplateFile | null,
  { isRoot, refresh }: { isRoot: boolean; refresh: string },
) {
  const [inherited, setInherited] = useState<{
    store: TemplateStoreAdapter;
    key: string;
    template: TemplateFile | null;
  }>();
  const id = shown?.id ?? null;
  const parent = shown?.parent ?? null;
  const key = `${id ?? ''}\n${parent ?? ''}\n${String(isRoot)}`;
  useEffect(() => {
    if (id === null) return;
    let current = true;
    const load = isRoot
      ? Promise.resolve(null)
      : loadInherited(store, { formatVersion: 1, id, parent });
    void load.then((template) => {
      if (current) setInherited({ store, key, template });
    });
    return () => {
      current = false;
    };
  }, [store, key, id, parent, isRoot, refresh]);
  return inherited?.store === store && inherited.key === key ? inherited.template : undefined;
}

// The saved version of a template at a revision, as the store lists it.
async function versionAt(store: TemplateStoreAdapter, id: string, revision: string) {
  if (!store.versions) return undefined;
  const listed = await valueOf(async () => (await store.versions?.(id)) ?? UNAVAILABLE);
  return listed.find((version) => version.revision === revision);
}

type RequestCore = Omit<WorkspaceCore, 'request'> & { setLoading: (loading: boolean) => void };

// Looking up the version is part of the same navigation as showing it.
async function showRevision(
  core: Omit<WorkspaceCore, 'request'>,
  revision: string | null,
  navigation: () => boolean,
) {
  const id = core.opened.current()?.draft.id;
  const sameTemplate = core.opened.tag();
  const isCurrent = () => navigation() && sameTemplate();
  try {
    const version = id && revision ? await versionAt(core.store, id, revision) : undefined;
    await showVersion(core, version ?? null, isCurrent);
  } catch (error) {
    if (isCurrent()) report(core, error);
  }
}

type RequestedTemplate = {
  store: TemplateStoreAdapter;
  id: string | null;
  revision: string | null;
  announce: boolean;
  navigation?: AbortSignal;
};

async function loadRequestedTemplate(
  core: RequestCore,
  { id, revision, announce }: RequestedTemplate & { id: string },
  isCurrent: () => boolean,
) {
  core.setLoading(true);
  try {
    const {
      template,
      revision: latestRevision,
      sequence,
    } = await valueOf(() => core.store.load(id));
    if (!isCurrent()) return;
    core.setLoading(false);
    core.opened.replace({
      store: core.store,
      saved: { revision: latestRevision, sequence },
      stored: template,
      draft: template,
    });
    clear(core);
    if (announce) core.onTemplateIdChange?.(id);
    if (revision && isCurrent()) await showRevision(core, revision, isCurrent);
  } catch (error) {
    if (!isCurrent()) return;
    core.setLoading(false);
    report(core, error);
  }
}

// Loads the template each request names and opens it with a fresh draft, at a saved version when
// asked; a template that fails to load leaves the one open as it is. The host is told of a template
// the reader opened.
function useRequestedTemplate(
  core: RequestCore,
  initial: { id: string | null; revision: string | null },
) {
  const [requested, setRequested] = useState<RequestedTemplate>({
    ...initial,
    store: core.store,
    announce: false,
  });
  const latest = useRef(core);
  useEffect(() => {
    latest.current = core;
  }, [core]);
  useEffect(() => {
    const { id, store } = requested;
    if (id === null) return;
    const now = { ...latest.current, store };
    const navigation = requested.navigation ?? now.opened.navigate();
    if (navigation.aborted) return;
    let mounted = true;
    void loadRequestedTemplate(now, { ...requested, id }, () => mounted && !navigation.aborted);
    return () => {
      mounted = false;
    };
  }, [requested]);
  const request = (id: string | null, options: TemplateRequest = {}) => {
    const navigation = core.beginNavigation();
    if (id === null) {
      core.opened.replace(null);
      clear(core);
      if (options.announce) core.onTemplateIdChange?.(null);
    }
    setRequested({
      store: options.store ?? core.store,
      id,
      revision: options.revision ?? null,
      announce: options.announce ?? false,
      navigation,
    });
  };
  return { request, requestedId: requested.id };
}

/** A new template's settings: no id or name yet, and one editable section of its own. */
function blankTemplate(): TemplateFile {
  const empty: TemplateFile = { formatVersion: 1, id: '' };
  return { ...empty, sections: [{ name: createSectionName(empty), editable: true }] };
}

// What keeps the open template from being saved: no id, or a parent that inherits from it.
function saveProblemOf(draft: TemplateFile | undefined, templates: readonly TemplateSummary[]) {
  if (!draft) return null;
  if (!draft.id) return 'no-id' as const;
  const byId = new Map(templates.map((template) => [template.id, template]));
  const cycle =
    draft.parent && hasTemplateParentCycle(draft.id, draft.parent, (id) => byId.get(id));
  return cycle ? ('parent-cycle' as const) : null;
}

/** The workspace's state and requests. */
export function useTemplateWorkspace(options: TemplateWorkspaceOptions) {
  const { store, onTemplateIdChange, onRevisionChange } = options;
  const [open, opened] = useOpenTemplate();
  const [viewing, setViewing] = useState<ViewedVersion | null>(null);
  const [conflict, setConflict] = useState(false);
  const [problem, setProblem] = useState<WorkspaceProblem | null>(null);
  const [isLoading, setLoading] = useState(Boolean(options.defaultTemplateId));
  const shown = viewing?.template ?? open?.draft ?? null;
  const isRoot = shown !== null && (options.isRoot?.(shown) ?? false);
  const editingStore = open?.store ?? store;
  const { templates, parents, relist } = useTemplateCatalog(store, editingStore);
  const refresh = `${String(opened.generation)}\n${viewing?.version.revision ?? ''}`;
  const inherited = useInherited(editingStore, shown, { isRoot, refresh });
  const resolved = useMemo(
    () => (shown ? mergeTemplateFiles(inherited ?? null, shown) : null),
    [inherited, shown],
  );
  const isDirty = useMemo(() => open !== null && (open.saved === null || isChanged(open)), [open]);
  const beginNavigation = () => {
    setLoading(false);
    return opened.navigate();
  };
  const checkDraft = (draft: TemplateFile) =>
    validateWrite(draft, {
      store: editingStore,
      inherited: options.isRoot?.(draft)
        ? null
        : draft === shown && !isRoot
          ? inherited
          : undefined,
      referenceTypes: options.referenceTypes,
    });
  const setters = { store, opened, setViewing, setConflict, setProblem, relist, beginNavigation };
  const callbacks = { onTemplateIdChange, onRevisionChange, checkDraft };
  const { request, requestedId } = useRequestedTemplate(
    { ...setters, ...callbacks, setLoading },
    { id: options.defaultTemplateId ?? null, revision: options.defaultRevision ?? null },
  );
  const core: WorkspaceCore = { ...setters, ...callbacks, store: editingStore, request };
  const sameTemplate = opened.tag();
  return {
    templates,
    parents,
    requestedId,
    generation: opened.generation,
    open,
    viewing,
    resolved,
    isDirty,
    isLoading,
    conflict,
    problem,
    /** What keeps the open template from being saved, if anything. */
    saveProblem: saveProblemOf(open?.draft, parents),
    /** Supersedes pending navigation before asking whether the writer will leave the draft. */
    beginNavigation,
    /** Opens a stored template by id, or none, and tells the host once it is open. */
    openTemplate: (templateId: string | null, revision?: string | null) =>
      request(templateId, { announce: true, revision }),
    /** Opens a new, unsaved template (`blankTemplate`), and tells the host none is stored open. */
    createTemplate: () => {
      const fresh = blankTemplate();
      beginNavigation();
      opened.replace({ store, saved: null, stored: fresh, draft: fresh });
      clear(core);
      onTemplateIdChange?.(null);
    },
    change: (draft: TemplateFile) => {
      if (sameTemplate()) opened.update((current) => current && { ...current, draft });
    },
    /** Drops the draft's changes: a saved template's settings go back to the stored ones. */
    discard: () => {
      const current = opened.current();
      opened.replace(current?.saved ? { ...current, draft: current.stored } : null);
    },
    /** Shows the saved version of the open template at a revision, or the template with null. */
    viewRevision: (revision: string | null) => {
      const navigation = beginNavigation();
      return showRevision(core, revision, () => !navigation.aborted);
    },
    ...workspaceRequests(core),
  };
}

/** The workspace's state and requests, as `useTemplateWorkspace` returns them. */
export type TemplateWorkspaceState = ReturnType<typeof useTemplateWorkspace>;
