// The in-memory template store: every saved revision of each template, which loads, saves, lists
// and versions read, with subscribers told of each save.

import type { TemplateFile, TemplatePin } from '../model/format/template-format.js';
import { resolveTemplateFile } from '../model/format/template-format-resolve.js';
import { BASE_TEMPLATE, BASE_TEMPLATE_ID } from '../model/templates/base-template.js';
import type {
  HostResult,
  SavedState,
  StoredTemplate,
  TemplateStoreAdapter,
  TemplateSummary,
  TemplateVersion,
} from './adapters.js';
import { notFound, savedState } from './memory-documents.js';

/** What the in-memory template store records each save with. */
interface MemoryTemplatesOptions {
  /** The id of the person saving. */
  author: () => string;
  /** The time a save is made at. */
  now: () => Date;
}

type StoredRevision = StoredTemplate & TemplateVersion;

const stateOf = ({ revision, sequence }: SavedState): SavedState => ({ revision, sequence });

// Each template at its latest revision, as a list shows it.
const summariesOf = (byId: ReadonlyMap<string, readonly StoredRevision[]>): TemplateSummary[] =>
  [...byId.values()].flatMap((revisions) => {
    const last = revisions.at(-1);
    if (!last) return [];
    const { id, name, parent } = last.template;
    return [{ id, name: name ?? null, parent: parent ?? null, ...stateOf(last) }];
  });

const versionOf = ({ savedAt, author, ...revision }: StoredRevision): TemplateVersion => ({
  ...stateOf(revision),
  savedAt,
  author,
});

const failure = <T>(kind: 'conflict' | 'denied', message: string): HostResult<T> => ({
  ok: false,
  error: { kind, message },
});

function snapshotTemplate(
  byId: ReadonlyMap<string, readonly StoredRevision[]>,
  pin: TemplatePin | null,
): HostResult<TemplateFile> {
  const revisions = pin ? byId.get(pin.id) : undefined;
  const found = pin?.revision
    ? revisions?.find((each) => each.revision === pin.revision)
    : revisions?.at(-1);
  if (pin && !found) return notFound(pin.revision ?? pin.id);
  const template = resolveTemplateFile(found?.template ?? BASE_TEMPLATE, {
    baseTemplateId: BASE_TEMPLATE_ID,
    loadTemplate: (id) =>
      byId.get(id)?.at(-1)?.template ?? (id === BASE_TEMPLATE_ID ? BASE_TEMPLATE : null),
  });
  return { ok: true, value: structuredClone(template) };
}

/**
 * A template store over the templates given, each listed again being its next revision. A save
 * checks the base revision, a new template's id must be free, and a template another inherits
 * cannot be removed.
 */
export function createMemoryTemplates(
  initial: readonly TemplateFile[],
  { author, now }: MemoryTemplatesOptions,
): TemplateStoreAdapter & { snapshot(pin: TemplatePin | null): HostResult<TemplateFile> } {
  const byId = new Map<string, StoredRevision[]>();
  // A recreated id must not reuse a revision a stale editor is still saving against.
  const removed = new Map<string, number>();
  const listeners = new Map<string, Set<(state: SavedState) => void>>();
  const record = (template: TemplateFile): SavedState => {
    const revisions = byId.get(template.id) ?? [];
    const saved: StoredRevision = {
      ...savedState((revisions.at(-1)?.sequence ?? removed.get(template.id) ?? 0) + 1),
      template: structuredClone(template),
      savedAt: now().toISOString(),
      author: author(),
    };
    revisions.push(saved);
    removed.delete(template.id);
    byId.set(template.id, revisions);
    for (const listener of Array.from(listeners.get(template.id) ?? [])) listener(stateOf(saved));
    return stateOf(saved);
  };
  for (const template of initial) record(template);
  const latest = (templateId: string) => byId.get(templateId)?.at(-1);
  return {
    snapshot: (pin) => snapshotTemplate(byId, pin),
    load: (templateId, { revision } = {}) => {
      const revisions = byId.get(templateId) ?? [];
      const found = revision
        ? revisions.find((each) => each.revision === revision)
        : latest(templateId);
      if (!found) return Promise.resolve(notFound(revision ?? templateId));
      const { template } = found;
      return Promise.resolve({ ok: true, value: structuredClone({ template, ...stateOf(found) }) });
    },
    list: () => Promise.resolve({ ok: true, value: summariesOf(byId) }),
    save: (templateId, { template, baseRevision }) => {
      const current = latest(templateId);
      if (!current) return Promise.resolve(notFound(templateId));
      if (current.revision !== baseRevision) {
        return Promise.resolve(failure('conflict', `Template ${templateId} was saved meanwhile.`));
      }
      return Promise.resolve({ ok: true, value: record({ ...template, id: templateId }) });
    },
    create: (template) => {
      if (byId.has(template.id)) {
        return Promise.resolve(failure('conflict', `A template with id ${template.id} exists.`));
      }
      return Promise.resolve({ ok: true, value: record(template) });
    },
    remove: (templateId) => {
      const current = latest(templateId);
      if (!current) return Promise.resolve(notFound(templateId));
      const child = [...byId.values()].find((each) => each.at(-1)?.template.parent === templateId);
      if (child) {
        return Promise.resolve(failure('denied', `Template ${templateId} has templates under it.`));
      }
      removed.set(templateId, current.sequence);
      byId.delete(templateId);
      return Promise.resolve({ ok: true, value: null });
    },
    versions: (templateId) => {
      const revisions = byId.get(templateId);
      if (!revisions) return Promise.resolve(notFound(templateId));
      return Promise.resolve({ ok: true, value: revisions.map(versionOf).reverse() });
    },
    subscribe: (templateId, onSaved) => {
      const set = listeners.get(templateId) ?? new Set();
      set.add(onSaved);
      listeners.set(templateId, set);
      return () => {
        set.delete(onSaved);
      };
    },
  };
}
