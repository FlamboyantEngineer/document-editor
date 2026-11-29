import { closeHistory, history } from 'prosemirror-history';
import { type EditorState, Plugin, PluginKey, type PluginSpec } from 'prosemirror-state';

/** Identifies a search replacement in the history plugin's apply hook. */
export const searchHistoryKey = new PluginKey('search-history');

const defaultHistory: Plugin<object> = history();

// Keep the stock history state untouched. Its identity survives editor reconfiguration.
const pending = new WeakSet<object>();

/** Whether this editor's history already has the replacement's trailing boundary. */
export function willCloseSearchHistory(state: EditorState): boolean {
  const value = defaultHistory.getState(state);
  return value !== undefined && pending.has(value);
}

/** ProseMirror history with a separate undo step after a search replacement, including one queued by a host. */
export function createDocumentHistory(options?: Parameters<typeof history>[0]): Plugin {
  const stock: PluginSpec<object> = (options ? history(options) : defaultHistory).spec;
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
