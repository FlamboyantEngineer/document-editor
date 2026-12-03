// Deleting a range whose ends stand in different homes of running text, as from a paragraph into a
// table cell, a caption or a footnote entry: the selected text goes, and the text left on each side
// stays in its own home rather than joining across (DOCE-EDITING-2.10). Joined, the text of one home
// would move into the other, which a shared room holds as a deletion and a copy, so another writer's
// change to that text at the same moment would be lost or come back.

import type { Node, ResolvedPos, Slice } from 'prosemirror-model';
import {
  type Command,
  type EditorState,
  Plugin,
  PluginKey,
  TextSelection,
  type Transaction,
} from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';

// Nodes that only wrap blocks, which a home's running text passes through.
const WRAPPERS: ReadonlySet<string> = new Set([
  'bullet_list',
  'ordered_list',
  'list_item',
  'blockquote',
]);

// Whether a node holds running text: blocks, a paragraph among them, and no wrapper.
function holdsText(node: Node): boolean {
  if (node.inlineContent || node.isLeaf || WRAPPERS.has(node.type.name)) return false;
  const paragraph = node.type.schema.nodes['paragraph'];
  return paragraph !== undefined && node.type.contentMatch.matchType(paragraph) !== null;
}

// Whether a node is a table's cell.
const isCell = (node: Node): boolean => {
  const role: unknown = node.type.spec['tableRole'];
  return role === 'cell' || role === 'header_cell';
};

// The home of a position's text: where it starts, and whether it is a box of its own. The home is
// the nearest node around the textblock, past any wrappers, that holds running text, a box when it
// is a table's cell; or the textblock itself, a box too, when it stands in a node of its own kind,
// as a caption in its figure or a footnote entry in its page's notes.
function homeOf($pos: ResolvedPos): { at: number; box: boolean } {
  for (let depth = $pos.depth - 1; depth > 0; depth -= 1) {
    const node = $pos.node(depth);
    if (holdsText(node)) return { at: $pos.before(depth), box: isCell(node) };
    if (!WRAPPERS.has(node.type.name)) return { at: $pos.before($pos.depth), box: true };
  }
  return { at: 0, box: false };
}

// Whether a range's ends stand in text of different homes, one of them a box: a selection between
// two bodies, as across pages or sections, joins as it always did.
function crossesHomes(doc: Node, from: number, to: number): boolean {
  const $from = doc.resolve(from);
  const $to = doc.resolve(to);
  if (from >= to || !$from.parent.inlineContent || !$to.parent.inlineContent) return false;
  const [start, end] = [homeOf($from), homeOf($to)];
  return start.at !== end.at && (start.box || end.box);
}

// The footnotes whose references stand in a range, which take their entries with them.
function citedIn(doc: Node, from: number, to: number): Set<unknown> {
  const cited = new Set<unknown>();
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name === 'footnote_reference' && pos >= from && pos + node.nodeSize <= to)
      cited.add(node.attrs['footnoteId']);
    return true;
  });
  return cited;
}

// Whether a node may go whole: a table's cell may not, which would leave its row uneven, nor a
// footnote entry whose reference stays in the text.
const goesWhole = (node: Node, cited: Set<unknown>): boolean => {
  if (isCell(node)) return false;
  return node.type.name !== 'footnote_entry' || cited.has(node.attrs['footnoteId']);
};

// Whether a text block of running text may go from among its siblings: one that is a box of its
// own, as a caption, stays, and so does a block its parent cannot do without.
const fallsAway = (parent: Node, index: number): boolean =>
  holdsText(parent) && parent.canReplace(index, index + 1);

// Deletes a range without joining across it: the selected part of each textblock, and each block
// it holds whole, except a table's cells and the footnote entries whose references it keeps, whose
// text alone goes. The caret goes where the range started.
function deleteInPlace(tr: Transaction, from: number, to: number): Transaction {
  const ranges: { from: number; to: number }[] = [];
  const cited = citedIn(tr.doc, from, to);
  tr.doc.nodesBetween(from, to, (node, ...[pos, parent, index]) => {
    const end = pos + node.nodeSize;
    if (pos >= from && end <= to && goesWhole(node, cited)) {
      ranges.push({ from: pos, to: end });
      return false;
    }
    if (!node.isTextblock) return true;
    const start = Math.max(from, pos + 1);
    const stop = Math.min(to, end - 1);
    // A text block whose whole text goes, among other blocks, goes whole, as a join would take it.
    if (start === pos + 1 && stop === end - 1 && parent && fallsAway(parent, index))
      ranges.push({ from: pos, to: end });
    else if (stop > start) ranges.push({ from: start, to: stop });
    return false;
  });
  const start = tr.steps.length;
  for (const range of ranges.reverse()) tr.delete(range.from, range.to);
  const at = tr.mapping.slice(start).map(from, -1);
  return tr.setSelection(TextSelection.near(tr.doc.resolve(at)));
}

// The selection's range when it is text whose ends stand in different homes, or null.
function crossing(state: EditorState): { from: number; to: number } | null {
  const { selection } = state;
  if (!(selection instanceof TextSelection)) return null;
  const { from, to } = selection;
  return crossesHomes(state.doc, from, to) ? { from, to } : null;
}

/** Deletes a selection whose ends stand in different homes of running text, without joining them. */
export const deleteAcrossHomes: Command = (state, dispatch) => {
  const range = crossing(state);
  if (!range) return false;
  dispatch?.(deleteInPlace(state.tr, range.from, range.to).scrollIntoView());
  return true;
};

// Puts a slice where a crossing selection started, once its text is deleted in place.
function replaceInPlace(state: EditorState, slice: Slice): Transaction | null {
  const range = crossing(state);
  if (!range) return null;
  return deleteInPlace(state.tr, range.from, range.to).replaceSelection(slice).scrollIntoView();
}

// Cuts a crossing selection: copied as the view copies, then deleted in place.
function cutInPlace(view: EditorView, event: ClipboardEvent): boolean {
  const range = crossing(view.state);
  const data = event.clipboardData;
  if (!range || !data) return false;
  const { dom, text } = view.serializeForClipboard(view.state.selection.content());
  event.preventDefault();
  data.clearData();
  data.setData('text/html', dom.innerHTML);
  data.setData('text/plain', text);
  const tr = deleteInPlace(view.state.tr, range.from, range.to);
  view.dispatch(tr.scrollIntoView().setMeta('uiEvent', 'cut'));
  return true;
}

/**
 * Typing over, pasting over and cutting a selection whose ends stand in different homes of running
 * text delete it in place, as Backspace and Delete do (`deleteAcrossHomes`), so neither side's text
 * joins the other.
 */
export function createDeleteInPlace(): Plugin {
  return new Plugin({
    key: new PluginKey('delete-in-place'),
    props: {
      handleTextInput(view, ...[from, to, text]) {
        if (!crossesHomes(view.state.doc, from, to)) return false;
        const tr = deleteInPlace(view.state.tr, from, to);
        view.dispatch(tr.insertText(text).scrollIntoView());
        return true;
      },
      handlePaste(view, _event, slice) {
        const tr = replaceInPlace(view.state, slice);
        if (!tr) return false;
        view.dispatch(tr.setMeta('uiEvent', 'paste'));
        return true;
      },
      handleDOMEvents: { cut: cutInPlace },
    },
  });
}
