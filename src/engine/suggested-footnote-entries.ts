// The footnote entries whose markers a suggestion inserts or deletes, marked for the stylesheet to
// mark them as it marks their markers (DOCE-FOOTNOTES-1.8): deleting a marker shows its entry struck.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { Plugin, PluginKey } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { idOf } from './footnote-model.js';
import { isInlineTextOnly } from './transaction-kind.js';

const SUGGESTED = new Set(['insertion', 'deletion']);

// Each footnote entry whose marker a suggestion inserts or deletes, with `data-footnote-suggestion`
// naming which (DOCE-FOOTNOTES-1.8).
function entryDecorations(doc: ProseMirrorNode): DecorationSet {
  const changes = new Map<string, string>();
  const entries: { pos: number; node: ProseMirrorNode }[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'footnote_entry') {
      entries.push({ pos, node });
      return false;
    }
    if (node.type.name !== 'footnote_reference') return !node.isText;
    const id = idOf(node);
    const mark = node.marks.find((each) => SUGGESTED.has(each.type.name));
    if (id && mark && !changes.has(id)) changes.set(id, mark.type.name);
    return false;
  });
  if (changes.size === 0) return DecorationSet.empty;
  const decorations = entries.flatMap(({ pos, node }) => {
    const change = changes.get(idOf(node) ?? '');
    if (!change) return [];
    const attrs = { 'data-footnote-suggestion': change };
    return [Decoration.node(pos, pos + node.nodeSize, attrs, { footnoteSuggestion: change })];
  });
  return DecorationSet.create(doc, decorations);
}

const suggestedEntriesKey = new PluginKey<DecorationSet>('suggested-footnote-entries');

/**
 * Marks each footnote entry whose marker a suggestion inserts or deletes with
 * `data-footnote-suggestion` (`insertion` or `deletion`), so deleting a marker shows its entry
 * struck. Found again after any change but typing, which only maps them.
 */
export function createSuggestedFootnoteEntries(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: suggestedEntriesKey,
    state: {
      init: (_config, state) => entryDecorations(state.doc),
      apply(...[tr, set, , after]) {
        if (!tr.docChanged) return set;
        return isInlineTextOnly(tr) ? set.map(tr.mapping, tr.doc) : entryDecorations(after.doc);
      },
    },
    props: { decorations: (state) => suggestedEntriesKey.getState(state) ?? null },
  });
}
