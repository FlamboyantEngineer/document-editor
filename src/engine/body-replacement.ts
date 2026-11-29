// A projected edit can replay the original insertion on the canonical selection even when a
// visual page split has divided the selected bodies into more ranges.
import type { Fragment, Slice } from 'prosemirror-model';
import type { SelectionRange, Transaction } from 'prosemirror-state';

const replacements = new WeakMap<
  Transaction,
  { slice: Slice; steps: number; standalone: boolean }
>();

export function recordBodyReplacement(tr: Transaction, slice: Slice, startingSteps: number): void {
  replacements.set(tr, { slice, steps: tr.steps.length, standalone: startingSteps === 0 });
}

/** Whether any part of the transaction replaced selected page body content across regions. */
export function replacedBodySelection(tr: Transaction): boolean {
  return replacements.has(tr);
}

/** The slice that a standalone body replacement put at the beginning of the selection. */
export function bodyReplacement(tr: Transaction): Slice | undefined {
  const change = replacements.get(tr);
  return change?.standalone && change.steps === tr.steps.length ? change.slice : undefined;
}

// An inline edit in an existing paragraph keeps its identity and can be expressed as a tracked
// text change. A closed block paste brings its own block attributes.
export function replaceBodyRange(
  tr: Transaction,
  range: SelectionRange,
  replacement: {
    blocks: Fragment;
    keepParagraph: boolean;
  },
) {
  const { blocks, keepParagraph } = replacement;
  const body = range.$from.parent;
  const old = body.firstChild;
  const next = blocks.firstChild;
  if (
    keepParagraph &&
    body.childCount === 1 &&
    blocks.childCount === 1 &&
    old?.type.name === 'paragraph' &&
    next?.type === old.type
  ) {
    if (!old.content.eq(next.content))
      tr.replaceWith(range.$from.pos + 1, range.$to.pos - 1, next.content);
  } else if (!body.content.eq(blocks)) tr.replaceWith(range.$from.pos, range.$to.pos, blocks);
}
