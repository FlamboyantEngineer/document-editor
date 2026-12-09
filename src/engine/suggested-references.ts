// Removing a reference while suggesting (DOCE-SUGGESTIONS-1.16): the reference's text is suggested
// for deletion and the same text, without the reference, suggested in its place, so another reader
// can reject the removal and a writer who may only suggest changes nothing the room would refuse.

import { Fragment, type Mark, type Node as ProseMirrorNode } from 'prosemirror-model';
import type { RemoveMarkStep } from 'prosemirror-transform';
import { inlineRuns, type Suggesting, suggestReplacing } from './suggestions.js';

// Marks a copy of suggested text leaves behind: the reference taken off, and the review marks of
// the text it replaces, which the suggestion marks again.
const LEFT_BEHIND = new Set(['reference', 'insertion', 'deletion', 'format_change']);

// The spans of a range that carry a reference, its runs side by side merged, each with its runs.
function referenceSpans(doc: ProseMirrorNode, step: RemoveMarkStep, suggesting: Suggesting) {
  const spans: { from: number; to: number }[] = [];
  for (const run of inlineRuns(doc, step.from, step.to)) {
    const held = step.mark.type.isInSet(run.marks);
    if (!held || suggesting.deletion.isInSet(run.marks)) continue;
    const last = spans.at(-1);
    if (last?.to === run.from) last.to = run.to;
    else spans.push({ from: run.from, to: run.to });
  }
  return spans;
}

// The inline content of a span as it reads without the reference.
function copyWithout(doc: ProseMirrorNode, { from, to }: { from: number; to: number }): Fragment {
  const nodes: ProseMirrorNode[] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isInline) return true;
    const cut = node.isText
      ? node.cut(Math.max(from - pos, 0), Math.min(to - pos, node.nodeSize))
      : node;
    nodes.push(cut.mark(cut.marks.filter((mark: Mark) => !LEFT_BEHIND.has(mark.type.name))));
    return false;
  });
  return Fragment.from(nodes);
}

/**
 * Suggests a step that takes a reference off text: each span of the text it covers that is not
 * already suggested for deletion is suggested replaced by its own text without the reference.
 * False when a span cannot be suggested.
 */
export function suggestReferenceRemoval(suggesting: Suggesting, step: RemoveMarkStep): boolean {
  const { doc } = suggesting.tr;
  // Back to front, so the spans not yet replaced keep their positions.
  for (const span of referenceSpans(doc, step, suggesting).reverse()) {
    const copy = copyWithout(suggesting.tr.doc, span);
    if (suggestReplacing(suggesting, [span.from, span.to], copy) === null) return false;
  }
  return true;
}
