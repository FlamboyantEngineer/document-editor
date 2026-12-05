// A value a transaction carries from the code that makes it to the code that reads it, such as
// the undo plugin's direction or a sync plugin's change. ProseMirror's own metadata holds any
// value under a name; this keeps the type the writer set, so the reader needs no assertion. The
// name is still set, so code that only asks whether a transaction carries it sees it.

import type { PluginKey, Transaction } from 'prosemirror-state';

/** A value of type `V` carried by transactions, set and read through the same entry. */
interface TransactionMeta<V> {
  /** Has `tr` carry `value`, and gives `tr` back. */
  set(tr: Transaction, value: V): Transaction;
  /** The value `tr` carries; undefined when it carries none. */
  get(tr: Transaction): V | undefined;
}

/** A typed entry for the metadata a transaction carries under `name`. */
export function transactionMeta<V>(name: string | PluginKey): TransactionMeta<V> {
  const values = new WeakMap<Transaction, V>();
  return {
    set(tr, value) {
      values.set(tr, value);
      return tr.setMeta(name, value);
    },
    get: (tr) => values.get(tr),
  };
}
