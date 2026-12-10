// The transactions whose resulting state was actually committed. A host can batch state updates,
// so a committed state can carry more than one change, and a state React discards tells no one.

import type { RichTextStateUpdate } from '@flamboyantengineer/ui-components/rich-text-editor';
import type { EditorState, Transaction } from 'prosemirror-state';
import { isFunction } from '../../utils/value-guards.js';

interface RecordedChange {
  readonly transaction: Transaction;
  readonly previous: RecordedChange | undefined;
}

/** Matches the dispatch body's accepted transaction to the state the host's updater produces. */
export function createCommittedChanges() {
  const byState = new WeakMap<EditorState, RecordedChange>();
  const notified = new WeakSet<Transaction>();
  let accepting: Transaction | undefined;
  return {
    apply: (tr: Transaction, commit: () => void) => {
      const previous = accepting;
      accepting = tr.docChanged ? tr : undefined;
      try {
        commit();
      } finally {
        accepting = previous;
      }
    },
    track: (update: RichTextStateUpdate): ((state: EditorState) => EditorState) => {
      const transaction = accepting;
      return (state) => {
        const next = isFunction(update) ? update(state) : update;
        if (next === state) return next;
        const previous = byState.get(state);
        // An update can run during a discarded render. Remember only its result here and notify
        // from the commit hook, after any plugin filters have run.
        const change =
          transaction && !next.doc.eq(state.doc) ? { transaction, previous } : previous;
        if (change) byState.set(next, change);
        return next;
      };
    },
    publish(state: EditorState, notify: (tr: Transaction) => void) {
      const final = byState.get(state);
      if (!final) return;
      const transactions: Transaction[] = [];
      for (let change: RecordedChange | undefined = final; change; change = change.previous)
        if (!notified.has(change.transaction)) transactions.push(change.transaction);
      byState.delete(state);
      for (const transaction of transactions.reverse()) {
        notified.add(transaction);
        notify(transaction);
      }
    },
  };
}
