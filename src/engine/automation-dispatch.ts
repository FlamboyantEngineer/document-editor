// A plan is only a proposed transaction. An editor can queue it or refuse it, and the
// host may store its comments only once the same change has committed with live anchors.
import type { EditorView } from 'prosemirror-view';
import type { AutomationApplied, AutomationResult } from './automation.js';
import { missingAnchor } from './automation-anchors.js';
import { dispatchWithReceipt } from './dispatch-receipt.js';

export type AutomationDispatchResult =
  | AutomationResult
  | {
      readonly ok: false;
      readonly error: { readonly kind: 'pending' | 'refused'; readonly message: string };
    };

export function dispatchEdits(
  view: EditorView,
  plan: AutomationResult,
  onCommit?: (applied: AutomationApplied) => void,
): AutomationDispatchResult {
  if (!plan.ok) return plan;
  const { tr, threads } = plan.value;
  const status = dispatchWithReceipt(view, tr, {
    validate: (state) => missingAnchor(state.doc, threads) < 0,
    onCommit: () => onCommit?.(plan.value),
  });
  if (status === 'committed') return plan;
  const message =
    status === 'pending' ? 'Waiting for a committed change' : 'The change was refused';
  return { ok: false, error: { kind: status, message } };
}
