// The footnote entries whose markers a suggestion inserts or deletes, marked for the stylesheet to
// mark them as it marks their markers (DOCE-FOOTNOTES-1.8): deleting a marker shows its entry struck.
// A footnote can have more than one marker while a split, join or paste is pending (the struck block
// and its inserted copy both hold it); its entry is marked only when every marker goes the same way.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { Plugin, PluginKey } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { idOf } from './footnote-model.js';
import { isInlineTextOnly } from './transaction-kind.js';

interface Markers {
  // Whether every marker of the footnote is suggested for deletion, or as an insertion.
  deleted: boolean;
  inserted: boolean;
}

// What a footnote's markers make of its entry: `deletion` when accepting removes every marker,
// `insertion` when rejecting does, and nothing when the footnote stays either way.
function changeOf({ deleted, inserted }: Markers): string | undefined {
  if (deleted) return 'deletion';
  return inserted ? 'insertion' : undefined;
}

// Each footnote entry whose markers a suggestion inserts or deletes, with `data-footnote-suggestion`
// naming which (DOCE-FOOTNOTES-1.8).
function entryDecorations(doc: ProseMirrorNode): DecorationSet {
  const markers = new Map<string, Markers>();
  const entries: { pos: number; node: ProseMirrorNode }[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'footnote_entry') {
      entries.push({ pos, node });
      return false;
    }
    if (node.type.name !== 'footnote_reference') return !node.isText;
    const id = idOf(node);
    if (!id) return false;
    const has = (name: string) => node.marks.some((each) => each.type.name === name);
    const seen = markers.get(id) ?? { deleted: true, inserted: true };
    markers.set(id, {
      deleted: seen.deleted && has('deletion'),
      inserted: seen.inserted && has('insertion'),
    });
    return false;
  });
  if (![...markers.values()].some(changeOf)) return DecorationSet.empty;
  const decorations = entries.flatMap(({ pos, node }) => {
    const found = markers.get(idOf(node) ?? '');
    const change = found && changeOf(found);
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
