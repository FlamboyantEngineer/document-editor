import { closeHistory, history } from 'prosemirror-history';
import { type EditorState, Plugin, PluginKey } from 'prosemirror-state';
import { isObject } from '../utils/value-guards.js';

/** Identifies a search replacement in the history plugin's apply hook. */
export const searchHistoryKey = new PluginKey('search-history');

const defaultHistory = history();

// Keep the stock history state untouched. Its identity survives editor reconfiguration.
const pending = new WeakSet<object>();

/** Whether this editor's history already has the replacement's trailing boundary. */
export function willCloseSearchHistory(state: EditorState): boolean {
  const value: unknown = defaultHistory.getState(state);
  return isObject(value) && pending.has(value);
}

/** ProseMirror history with a separate undo step after a search replacement, including one queued by a host. */
export function createDocumentHistory(options?: Parameters<typeof history>[0]): Plugin {
  return withSearchBoundary(options ? history(options) : defaultHistory);
}

// The history plugin with its apply hook closing the undo step after a search replacement.
function withSearchBoundary<S extends object>(plugin: Plugin<S>): Plugin<S> {
  const stock = plugin.spec;
  const field = stock.state;
  if (!field) throw new Error('ProseMirror history requires its state field');
  return new Plugin({
    ...stock,
    state: {
      ...field,
      apply(...args) {
        const [tr, value] = args;
        const independent =
          tr.docChanged &&
          !tr.getMeta('appendedTransaction') &&
          tr.getMeta('addToHistory') !== false;
        const closes = pending.has(value);
        if (independent && closes) closeHistory(tr);
        const updated = field.apply.call(this, ...args);
        if (independent ? tr.getMeta(searchHistoryKey) === true : closes) pending.add(updated);
        return updated;
      },
    },
  });
}
