// Image uploads can finish in any order. Keep a separate place for each while its upload is
// outstanding, following the mappings applied to this editor state, including a peer's edits.
import { PluginKey, Selection, type StateField, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { isFields, isSymbol } from '../utils/value-guards.js';

type Bookmarks = ReadonlyMap<symbol, Selection | null>;
export const pasteKey = new PluginKey<Bookmarks>('clipboard');

function move(selection: Selection | null, tr: Transaction): Selection | null {
  if (!selection || !tr.docChanged) return selection;
  const { $from } = selection;
  // A bookmark on a deleted paragraph must not become a bookmark on its neighbour.
  if ($from.depth && tr.mapping.mapResult($from.before(), 1).deletedAcross) return null;
  if (tr.mapping.mapResult($from.pos, 1).deletedAcross) return null;
  return selection.map(tr.doc, tr.mapping);
}

export const pasteBookmarks: StateField<Bookmarks> = {
  init: () => new Map(),
  apply(tr, previous) {
    const meta: unknown = tr.getMeta(pasteKey);
    if (!meta && (!tr.docChanged || !previous.size)) return previous;
    const next = new Map<symbol, Selection | null>();
    for (const [id, at] of previous) next.set(id, move(at, tr));
    if (isFields(meta) && isSymbol(meta.id)) {
      if (meta.selection instanceof Selection && meta.selection.$from.doc === tr.doc)
        next.set(meta.id, meta.selection);
      else next.delete(meta.id);
    }
    return next;
  },
};

/** Start tracking an upload on a view with the clipboard plugin, until its release. */
export function followPaste(view: EditorView, selection: Selection) {
  if (!pasteKey.getState(view.state)) return undefined;
  const id = Symbol();
  view.dispatch(view.state.tr.setMeta(pasteKey, { id, selection }).setMeta('addToHistory', false));
  return {
    id,
    release() {
      if (!view.isDestroyed && pasteKey.getState(view.state))
        view.dispatch(view.state.tr.setMeta(pasteKey, { id }).setMeta('addToHistory', false));
    },
  };
}
