// The hard break a split paragraph's later fragment starts with (DOCE-PAGINATION-3.6): the split
// moves a break that ends a fragment's last line to the next fragment's start, and this marks it so
// the stylesheet hides it, as the layout takes it to start no line.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { Plugin, PluginKey } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { pagesSet } from './page-sets.js';
import { isContinued } from './split-parts.js';

const splitBreaksKey = new PluginKey<DecorationSet>('split-breaks');

/** The hook class on a hidden break at a fragment's start. */
const SPLIT_BREAK = 'de-split-break';

// The hard breaks continued textblocks start with inside a block at `pos`.
function breaksIn(block: ProseMirrorNode, pos: number, found: Decoration[]) {
  const mark = (node: ProseMirrorNode, at: number) => {
    if (isContinued(node) && node.firstChild?.type.name === 'hard_break') {
      found.push(Decoration.node(at + 1, at + 2, { class: SPLIT_BREAK }));
    }
  };
  if (block.isTextblock) return mark(block, pos);
  block.descendants((node, offset) => {
    if (node.isTextblock) mark(node, pos + 1 + offset);
    return !node.isTextblock && !node.isInline;
  });
}

// The sets of the pages read so far, by page node.
const kept = new WeakMap<ProseMirrorNode, DecorationSet>();

// The breaks a page's first block starts its later fragments with: only a page's first block
// continues one, and in it the first textblock, or each column's in a continued layout section,
// as the layout engine starts no line with any of them. Positions are the page's own.
function pageBreaks(page: ProseMirrorNode): DecorationSet {
  const known = kept.get(page);
  if (known) return known;
  const found: Decoration[] = [];
  page.forEach((region, offset) => {
    if (region.type.name === 'page_content' && region.firstChild)
      breaksIn(region.firstChild, offset + 1, found);
  });
  const set = found.length ? DecorationSet.create(page, found) : DecorationSet.empty;
  kept.set(page, set);
  return set;
}

// The breaks of every page, each page's kept by its node.
const splitBreaks = (doc: ProseMirrorNode) => pagesSet(doc, ({ node }) => pageBreaks(node));

/** Marks the hard break each later fragment of a split paragraph starts with. */
export function splitBreaksPlugin(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: splitBreaksKey,
    state: {
      init: (_config, state) => splitBreaks(state.doc),
      apply: (tr, set) => (tr.docChanged ? splitBreaks(tr.doc) : set),
    },
    props: { decorations: (state) => splitBreaksKey.getState(state) },
  });
}
