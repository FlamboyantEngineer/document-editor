// The page chrome a section repeats on each of its pages after the first: its header and footer,
// hidden from assistive technology, so a screen reader reads each section's header and footer once
// rather than on every page.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { Plugin } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { makeSet, pagesSet } from './page-sets.js';

const REPEATED = new Set(['page_header', 'page_footer']);
const HIDDEN = { 'aria-hidden': 'true' };

// The decorations of each projection document, and of each later page, made once.
const drawn = new WeakMap<ProseMirrorNode, DecorationSet>();

// A later page's set: its header and footer hidden.
function hiddenChrome(page: ProseMirrorNode): DecorationSet {
  const decorations: Decoration[] = [];
  page.forEach((region, offset) => {
    if (REPEATED.has(region.type.name))
      decorations.push(Decoration.node(offset, offset + region.nodeSize, HIDDEN));
  });
  return new makeSet(decorations, []);
}

const keptOrMade = (node: ProseMirrorNode, make: (node: ProseMirrorNode) => DecorationSet) => {
  const known = drawn.get(node);
  if (known) return known;
  const set = make(node);
  drawn.set(node, set);
  return set;
};

// Hides the header and footer of every page of a section after its first.
const repeatedChrome = (doc: ProseMirrorNode) =>
  pagesSet(doc, ({ node, inSection }) =>
    inSection === 0 ? DecorationSet.empty : keptOrMade(node, hiddenChrome),
  );

/** A projection plugin hiding the header and footer each section repeats on its later pages. */
export function pageChromeDecorations(): Plugin {
  return new Plugin({ props: { decorations: (state) => keptOrMade(state.doc, repeatedChrome) } });
}
