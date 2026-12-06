import type { Schema } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { createDocumentEditing } from '../engine/document-editing.js';
import type { DocumentVersion, HostResult, VersionStoreAdapter } from '../host/adapters.js';
import { createHistoricalComments } from '../host/historical-comments.js';
import { hostResult } from '../host/host-result.js';
import type { SessionStateContext } from './document-session.js';
import { loadPinnedTemplate, readStored } from './open-document.js';
import type { DocumentVersionsOptions, OpenedVersion } from './versions.js';

// Snapshot history uses its captured template; only content-only history resolves a live pin.
export async function openVersion(
  options: DocumentVersionsOptions & { schema: Schema; store: VersionStoreAdapter },
  version: DocumentVersion,
  signal?: AbortSignal,
): Promise<HostResult<OpenedVersion>> {
  const { host, session, schema, store } = options;
  const { loadSnapshot } = store;
  const snapshot = loadSnapshot
    ? await hostResult(() => loadSnapshot(session.documentId, version.revision, { signal }))
    : null;
  if (snapshot && !snapshot.ok) return snapshot;
  const loaded = snapshot
    ? { ok: true as const, value: snapshot.value.content }
    : await hostResult(() => store.load(session.documentId, version.revision, { signal }));
  if (!loaded.ok) return loaded;
  const threads = snapshot ? structuredClone(snapshot.value.threads) : null;
  const comments = createHistoricalComments(session.documentId, threads ?? []);
  const pin = loaded.value.template ?? null;
  const template = snapshot
    ? { ok: true as const, value: { template: structuredClone(snapshot.value.template) } }
    : await loadPinnedTemplate(host, pin, signal);
  if (!template.ok) return template;
  const read = readStored(loaded.value, schema);
  if (!read.ok) return read;
  const context: SessionStateContext = {
    template: () => template.value.template,
    author: () => null,
  };
  const state = options.createState
    ? options.createState(read.value.doc, context)
    : EditorState.create({ doc: read.value.doc, plugins: createDocumentEditing(schema, context) });
  return {
    ok: true,
    value: { version, state, template: template.value.template, pin, threads, comments },
  };
}
