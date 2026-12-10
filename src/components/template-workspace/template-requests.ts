// The template store requests the workspace makes, each settled as a value or the text of why it
// failed, and the template a template inherits, resolved through the store.

import type {
  HostError,
  SavedState,
  TemplateStoreAdapter,
  TemplateSummary,
} from '../../host/adapters.js';
import { type HostCall, hostResult } from '../../host/host-result.js';
import {
  BASE_TEMPLATE,
  BASE_TEMPLATE_ID,
  hasTemplateParentCycle,
  resolveTemplateFileAsync,
  type TemplateFile,
} from '../../model/index.js';
import { isFields } from '../../utils/value-guards.js';

/** A template open in the workspace: as stored, as edited, and the saved state it was read at. */
export interface OpenTemplate {
  /** The store that owns this draft and its base revision. */
  readonly store: TemplateStoreAdapter;
  /** The saved state the draft was edited from; null before its first save. */
  readonly saved: SavedState | null;
  readonly stored: TemplateFile;
  readonly draft: TemplateFile;
}

/** The value of a host result; a failure throws an error with its message, caused by the failure. */
export async function valueOf<T>(call: HostCall<T>): Promise<T> {
  const result = await hostResult(call);
  if (result.ok) return result.value;
  throw new Error(result.error.message ?? result.error.kind, { cause: result.error });
}

/** Whether an error is a store's failure of this kind. */
export const isFailure = <E>(error: E, kind: HostError['kind']) =>
  error instanceof Error && isFields(error.cause) && error.cause['kind'] === kind;

/** Whether the draft differs from the template as stored. */
export const isChanged = (open: OpenTemplate | null) =>
  open !== null &&
  open.draft !== open.stored &&
  JSON.stringify(open.draft) !== JSON.stringify(open.stored);

/**
 * What a template inherits: its parent resolved with the chain above it, ending at the base
 * template, which the store may hold and the library has otherwise. The base template inherits
 * nothing.
 */
export async function loadInherited(
  store: TemplateStoreAdapter,
  template: TemplateFile,
): Promise<TemplateFile | null> {
  const parentId = template.parent || (template.id === BASE_TEMPLATE_ID ? null : BASE_TEMPLATE_ID);
  if (!parentId) return null;
  const load = async (id: string) => {
    const loaded = await hostResult(() => store.load(id));
    if (loaded.ok) return loaded.value.template;
    return id === BASE_TEMPLATE_ID ? BASE_TEMPLATE : null;
  };
  const parent = await load(parentId);
  if (!isFields(parent)) return null;
  return resolveTemplateFileAsync(parent, { loadTemplate: load, baseTemplateId: BASE_TEMPLATE_ID });
}

/** Checks the submitted settings even when a host's layout omitted the Properties pane. */
export async function validateWrite(
  draft: TemplateFile,
  options: {
    store: TemplateStoreAdapter;
    inherited: TemplateFile | null | undefined;
    referenceTypes: readonly { type: string }[] | undefined;
  },
): Promise<void> {
  const { validateTemplateFile } = await import('../../model/format/template-format-validate.js');
  const { inherited, store, referenceTypes } = options;
  const parent = inherited === undefined ? await loadInherited(store, draft) : inherited;
  const [error] = validateTemplateFile(draft, {
    parent,
    referenceTypes: referenceTypes?.map(({ type }) => type),
  });
  if (error) throw new Error(error);
}

/**
 * The templates a template may inherit from, by id: every other stored template, one that inherits
 * from it marked as a cycle.
 */
export function parentOptionsOf(templateId: string, templates: readonly TemplateSummary[]) {
  const byId = new Map(templates.map((template) => [template.id, template]));
  return templates.flatMap((template) =>
    template.id === templateId
      ? []
      : [
          {
            id: template.id,
            label: template.name ?? template.id,
            cycle: hasTemplateParentCycle(templateId, template.id, (id) => byId.get(id)),
          },
        ],
  );
}
