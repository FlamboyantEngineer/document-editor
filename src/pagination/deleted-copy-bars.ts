// The deleted blocks' copies drawn on the pages (DOCE-VERSIONS-2.7), with the bars of their text
// blocks in the column of the document's own. The document's blocks are measured by their place in
// the canonical document, which a copy has none of, so the pages measure their copies themselves
// and keep each one's inset as a decoration: written straight onto the page, it would be read back
// as an edit and the copy drawn again.

import { Plugin, PluginKey, type Transaction } from 'prosemirror-state';
import { Decoration, type DecorationSet, type EditorView } from 'prosemirror-view';
import { deletedCopyDecorations } from './deleted-copies.js';

/** How far a copy's barred block sits inside its page's content, by its place on the pages. */
type CopyInsets = ReadonlyMap<number, { readonly left: number; readonly right: number }>;

const deletedCopyBarsKey = new PluginKey<CopyInsets>('deletedCopyBars');

// The insets measured from the drawn copies, by the transaction that carries them to the plugin's
// state.
const measuredInsets = new WeakMap<Transaction, CopyInsets>();

// The blocks of the copies that carry a bar: each copy that is a text block, and each one in one.
const BARRED_COPIES =
  '[data-diff-deleted-block][data-diff-change], [data-diff-deleted-block] [data-diff-change]';

const round = (value: number) => Math.round(value * 10) / 10;

// Where the view draws a block: the position before it, or null.
function positionOf(view: EditorView, block: HTMLElement): number | null {
  const inside = view.posAtDOM(block, 0);
  for (const pos of [inside - 1, inside]) {
    if (pos >= 0 && view.nodeDOM(pos) === block) return pos;
  }
  return null;
}

// The insets of the copies' barred blocks as drawn, unscaled by the zoom.
function measure(view: EditorView): CopyInsets {
  const insets = new Map<number, { left: number; right: number }>();
  const blocks = view.dom.querySelectorAll<HTMLElement>(BARRED_COPIES);
  if (!blocks.length) return insets;
  const owner = view.dom.ownerDocument.defaultView;
  const zoom = Number(owner?.getComputedStyle(view.dom).getPropertyValue('--de-zoom')) || 1;
  for (const block of blocks) {
    const pos = positionOf(view, block);
    if (pos === null) continue;
    const box = block.getBoundingClientRect();
    const area = (block.closest('.pm-page-content') ?? view.dom).getBoundingClientRect();
    insets.set(pos, {
      left: round((box.left - area.left) / zoom),
      right: round((area.right - box.right) / zoom),
    });
  }
  return insets;
}

const sameInsets = (left: CopyInsets, right: CopyInsets) =>
  left.size === right.size &&
  [...left].every(([pos, inset]) => {
    const other = right.get(pos);
    return other?.left === inset.left && other.right === inset.right;
  });

function decorate(state: { doc: EditorView['state']['doc'] }, insets: CopyInsets): DecorationSet {
  const copies = deletedCopyDecorations(state.doc);
  if (!insets.size) return copies;
  const placed: Decoration[] = [];
  for (const [pos, inset] of insets) {
    const node = pos < state.doc.content.size ? state.doc.nodeAt(pos) : null;
    // A text block's bar, or a block held with its caption, whose bar spans both.
    if (!node?.isTextblock && node?.type.spec.unstored !== true) continue;
    const style = `--de-change-bar-inset-left: ${String(inset.left)}px; --de-change-bar-inset-right: ${String(inset.right)}px;`;
    placed.push(Decoration.node(pos, pos + node.nodeSize, { style }));
  }
  return placed.length ? copies.add(state.doc, placed) : copies;
}

/**
 * A projection plugin that draws the deleted blocks' copies its pages hold, each copy's bars in the
 * column of the document's own: it measures them after each drawing and `take`s a transaction that
 * sets their insets when they moved.
 */
export function deletedCopyBars(take: (set: (tr: Transaction) => Transaction) => void): Plugin {
  return new Plugin<CopyInsets>({
    key: deletedCopyBarsKey,
    state: {
      init: () => new Map(),
      apply(tr, insets) {
        const measured = measuredInsets.get(tr);
        if (measured) return measured;
        if (!tr.docChanged || !insets.size) return insets;
        const mapped = new Map<number, { left: number; right: number }>();
        for (const [pos, inset] of insets) {
          const result = tr.mapping.mapResult(pos, 1);
          if (!result.deletedAfter) mapped.set(result.pos, inset);
        }
        return mapped;
      },
    },
    props: {
      decorations: (state) => decorate(state, deletedCopyBarsKey.getState(state) ?? new Map()),
    },
    view(view) {
      const owner = view.dom.ownerDocument.defaultView;
      let frame = 0;
      const place = () => {
        if (!owner) return;
        owner.cancelAnimationFrame(frame);
        frame = owner.requestAnimationFrame(() => {
          if (view.isDestroyed) return;
          const insets = measure(view);
          const kept = deletedCopyBarsKey.getState(view.state) ?? new Map();
          if (!sameInsets(insets, kept))
            take((tr) => {
              measuredInsets.set(tr, insets);
              return tr.setMeta(deletedCopyBarsKey, true);
            });
        });
      };
      place();
      return { update: place, destroy: () => owner?.cancelAnimationFrame(frame) };
    },
  });
}
