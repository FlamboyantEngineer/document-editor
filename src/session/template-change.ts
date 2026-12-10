import type { EditorState } from 'prosemirror-state';
import type { EditorHost, HostResult, SavedState } from '../host/adapters.js';
import type { TemplateFile, TemplatePin } from '../model/format/template-format.js';
import { failure, loadPinnedTemplate } from './open-document.js';
import type { SessionStores } from './store-session.js';

const NOT_LOADED = failure('unavailable', 'The document is not loaded.');

// How many template changes each session's stores were asked for: only the last one asked shows.
const templateAsks = new WeakMap<SessionStores, number>();

/** The permission check and optional synchronous write before publishing a loaded template. */
export interface TemplateCommit {
  allowed(): boolean;
  apply?(template: TemplateFile): EditorState | undefined;
  changed?: (() => void) | undefined;
}

/** A template change shown: the document as it now is, and the template's saved state. */
interface TemplateChanged {
  doc: EditorState['doc'];
  saved: SavedState | null;
}

/**
 * Shows another template the document pins; a failure when it cannot load (the host's error), the
 * session closed or the document is gone (`unavailable`), the reader may not change it (`denied`),
 * or another change was asked for since (`conflict`), whichever load ends first. It writes nothing
 * into the session's status.
 */
export async function changeTemplate(
  {
    host,
    signal,
    isCurrent,
    commit,
  }: {
    host: EditorHost;
    signal: AbortSignal;
    isCurrent?: () => boolean;
    commit?: TemplateCommit | undefined;
  },
  stores: SessionStores,
  pin: TemplatePin | null,
): Promise<HostResult<TemplateChanged>> {
  const { document } = stores;
  const ask = (templateAsks.get(stores) ?? 0) + 1;
  templateAsks.set(stores, ask);
  const loaded = await loadPinnedTemplate(host, pin, signal);
  const stale = () => {
    if (signal.aborted) return failure('unavailable', 'The session was closed.');
    if (templateAsks.get(stores) !== ask || isCurrent?.() === false)
      return failure('conflict', 'Another template change was asked for since.');
    return null;
  };
  const before = stale();
  if (before) return { ok: false, error: before };
  if (commit?.allowed() === false)
    return { ok: false, error: failure('denied', 'The reader may not change the template.') };
  if (!loaded.ok) return loaded;
  if (!document.get()) return { ok: false, error: NOT_LOADED };
  const state = commit?.apply?.(loaded.value.template);
  const shown = document.get();
  // Publishing to the shared room can synchronously change what the session shows.
  const after = shown ? stale() : NOT_LOADED;
  if (!shown || after) return { ok: false, error: after ?? NOT_LOADED };
  const changed = {
    ...shown,
    state: state ?? shown.state,
    template: loaded.value.template,
    pin,
    templateUpdate: null,
  };
  document.set(changed, commit?.changed);
  return { ok: true, value: { doc: changed.state.doc, saved: loaded.value.saved } };
}
