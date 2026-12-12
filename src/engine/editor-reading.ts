// The displayed revision is per editor. A new search, a seed or a copy reads the latest
// choice directly, even before the host returns a refreshed state for an open search.

import { EditorState, Plugin, PluginKey } from 'prosemirror-state';
import { suggestionReading } from './suggestion-reading.js';

export type ReadingMarkup = Parameters<typeof suggestionReading>[1];
type ReadMarkup = () => ReadingMarkup;
const readingKey = new PluginKey<ReadMarkup>('editor-reading');

export function createEditorReading(read: ReadMarkup): Plugin<ReadMarkup> {
  return new Plugin({
    key: readingKey,
    state: { init: () => read, apply: (_, current) => current },
  });
}

export function activeMarkup(state: EditorState): ReadingMarkup {
  return readingKey.getState(state)?.() ?? 'all';
}

/** The selection, in a copy with only the displayed changes. */
export function selectedReading(state: EditorState): EditorState {
  const markup = activeMarkup(state);
  if (markup === 'all') return state;
  const { doc, mapping } = suggestionReading(state.doc, markup);
  if (doc === state.doc) return state;
  return EditorState.create({ doc, selection: state.selection.map(doc, mapping) });
}
