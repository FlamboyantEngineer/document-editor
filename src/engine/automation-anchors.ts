// Recheck anchors after the whole batch, then after any appended changes at commit.
import type { Node } from 'prosemirror-model';
import type { Transaction } from 'prosemirror-state';
import type { AutomationEdit, AutomationResult, CreatedThread } from './automation.js';
import { listCommentAnchors } from './comments.js';

export function missingAnchor(doc: Node, threads: readonly CreatedThread[]) {
  if (!threads.length) return -1;
  const anchors = new Set(listCommentAnchors(doc).map(({ thread }) => thread));
  return threads.findIndex(({ id }) => !anchors.has(id));
}

export function planned(
  tr: Transaction,
  threads: readonly CreatedThread[],
  edits: readonly AutomationEdit[],
): AutomationResult {
  const missing = missingAnchor(tr.doc, threads);
  if (missing !== -1) {
    const comments = edits.flatMap((edit, index) => (edit.op === 'comment' ? [index] : []));
    const index = comments[missing] ?? 0;
    return {
      ok: false,
      error: { kind: 'invalid', index, message: 'The batch removed the new comment anchor' },
    };
  }
  return { ok: true, value: { tr: tr.scrollIntoView(), threads } };
}
