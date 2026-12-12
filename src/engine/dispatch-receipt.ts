// A dispatch can be filtered, queued or discarded. Carry a receipt only through states that
// actually applied its transaction. Only a committed state may publish a receipt, never a
// speculative application by a React updater or the paged projection.
import { type EditorState, Plugin, PluginKey, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';

export type DispatchStatus = 'committed' | 'pending' | 'refused';

interface Receipt {
  status: DispatchStatus;
  controlled: boolean;
  readonly validate: (state: EditorState) => boolean;
  readonly onCommit: () => void;
}

const proposed = new WeakMap<Transaction, Receipt>();
export const receiptsKey = new PluginKey<readonly Receipt[]>('dispatch-receipts');

function publish(receipt: Receipt, state: EditorState) {
  if (receipt.status !== 'pending') return;
  // A host callback can dispatch again synchronously. Consume the receipt first so that
  // the nested view update cannot announce this change a second time.
  receipt.status = receipt.validate(state) ? 'committed' : 'refused';
  if (receipt.status === 'committed') receipt.onCommit();
}

export function publishReceipts(state: EditorState, controlled: boolean) {
  for (const receipt of receiptsKey.getState(state) ?? [])
    if (receipt.controlled === controlled) publish(receipt, state);
}

/** Keep the receipt with a change rewritten as a suggestion, until React commits it. */
export function controlledDispatch(tr: Transaction, made: Transaction) {
  const receipt = proposed.get(tr);
  if (!receipt) return;
  receipt.controlled = true;
  if (made.docChanged) proposed.set(made, receipt);
  else receipt.status = 'refused';
}

/** Standalone ProseMirror views commit in update. Controlled views wait for the host render. */
export function createDispatchReceipts() {
  return new Plugin<readonly Receipt[]>({
    key: receiptsKey,
    state: {
      init: () => [],
      apply(tr, previous) {
        const receipt = proposed.get(tr);
        if (!receipt && !previous.length) return previous;
        const pending = previous.filter((item) => item.status === 'pending');
        if (receipt && tr.docChanged && !tr.doc.eq(tr.before)) pending.push(receipt);
        return pending;
      },
    },
    view: () => ({ update: (view) => publishReceipts(view.state, false) }),
  });
}

interface DispatchOptions {
  readonly dispatch?: ((tr: Transaction) => void) | undefined;
  /** Return false if the committed state no longer contains the intended result. */
  readonly validate?: (state: EditorState) => boolean;
  readonly onCommit: () => void;
}

export function dispatchWithReceipt(
  view: EditorView,
  tr: Transaction,
  { dispatch = view.dispatch, validate, onCommit }: DispatchOptions,
): DispatchStatus {
  const before = view.state;
  const receipt: Receipt = {
    status: 'pending',
    controlled: false,
    validate: (state) => !view.isDestroyed && (!validate || validate(state)),
    onCommit,
  };
  proposed.set(tr, receipt);
  dispatch(tr);
  if (receipt.status !== 'pending' || receipt.controlled) return receipt.status;
  // A bare EditorView may have no receipt plugin. Only a synchronous document it actually
  // installed is evidence of success. A custom dispatcher can still be holding this change.
  if (view.state.doc === tr.doc && view.state.doc !== before.doc) publish(receipt, view.state);
  else if (!view.props.dispatchTransaction || view.state !== before) receipt.status = 'refused';
  return receipt.status;
}
