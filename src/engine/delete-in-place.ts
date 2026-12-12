// Deleting a range whose ends stand in different homes of running text, as from a paragraph into a
// table cell, a caption or a footnote entry: the selected text goes, and the text left on each side
// stays in its own home rather than joining across (DOCE-EDITING-2.10). Joined, the text of one home
// would move into the other, which a shared room holds as a deletion and a copy, so another writer's
// change to that text at the same moment would be lost or come back.

import { baseKeymap, chainCommands, deleteSelection } from 'prosemirror-commands';
import type { Node, ResolvedPos, Slice } from 'prosemirror-model';
import {
  type Command,
  EditorState,
  Plugin,
  PluginKey,
  TextSelection,
  type Transaction,
} from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { stringOrNull } from './attr-values.js';
import { captionHolderAt } from './caption-holder-range.js';
import type { KeyCommands } from './key-commands.js';
import { isSectionTextSelection } from './section-text-selection.js';
import { appendTransaction, captureTransaction } from './table-parts.js';
import { keepInputTiming } from './transaction-kind.js';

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

// Where a home starts, and whether it is a box of its own.
interface Home {
  readonly at: number;
  readonly box: boolean;
}

// The home of a position's text: where it starts, and whether it is a box of its own. The home is
// the nearest node around the textblock, past any wrappers, that holds running text, a box when it
// is a table's cell; or the textblock itself, a box too, when it stands in a node of its own kind,
// as a caption in its figure or a footnote entry in its page's notes.
function homeOf($pos: ResolvedPos): Home {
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

// The footnote a footnote entry holds the text of; undefined for any other node.
const entryOf = (node: Node): string | null =>
  node.type.name === 'footnote_entry' ? stringOrNull(node.attrs['footnoteId']) : null;

// Whether a text block of running text may go from among its siblings: one that is a box of its
// own, as a caption, stays, and so does a block its parent cannot do without.
const fallsAway = (parent: Node, index: number): boolean =>
  holdsText(parent) && parent.canReplace(index, index + 1);

// A range widened over the captioned object it covers whole from inside its caption, which stands
// before it: the caption goes whole with it (DOCE-EDITING-2.10). Deleting the object alone would
// leave a holder without it, which another rule then takes whole, with the text typed into it.
function overCaptioned(doc: Node, from: number, to: number) {
  const start = captionHolderAt(doc.resolve(from));
  return { from: start && start.to <= to ? start.from : from, to };
}

// Makes a deletion in place again on a fresh transaction, deleting text alone.
type Again = (tr: Transaction) => Transaction;

// How each deletion in place is made again deleting text alone, by its transaction.
const agains = new WeakMap<Transaction, Again>();

interface DeletionRange {
  from: number;
  to: number;
  /** A replacement still needs the first text block even if the entire text is selected. */
  keepStart?: boolean;
}

// Deletes a range without joining across it: the selected part of each textblock, and, unless it
// deletes `textOnly`, each block it holds whole, except a table's cells and the footnote entries
// whose references it keeps, whose text alone goes; and, unless it deletes `textOnly`, a captioned
// object it covers whole from inside its caption, with the caption (`overCaptioned`). The caret goes
// where the range started, or where such an object stood.
function deleteInPlace(tr: Transaction, selected: DeletionRange, textOnly = false) {
  const { from, to } = textOnly ? selected : overCaptioned(tr.doc, selected.from, selected.to);
  const retained = selected.keepStart ? selected.from - 1 : null;
  const ranges: { from: number; to: number }[] = [];
  const cited = citedIn(tr.doc, from, to);
  tr.doc.nodesBetween(from, to, (node, ...[pos, parent, index]) => {
    const end = pos + node.nodeSize;
    if (node.isTextblock) {
      const start = Math.max(from, pos + 1);
      const stop = Math.min(to, end - 1);
      // A text block whose whole text goes, among other blocks, goes whole, as a join takes it.
      const whole = !textOnly && pos !== retained && start === pos + 1 && stop === end - 1;
      if (whole && parent && (fallsAway(parent, index) || cited.has(entryOf(node))))
        ranges.push({ from: pos, to: end });
      else if (stop > start) ranges.push({ from: start, to: stop });
      return false;
    }
    // A selection into a table clears text even on the rows it crosses in full.
    if (textOnly || pos < from || end > to || isCell(node) || node.type.spec.tableRole === 'row')
      return true;
    ranges.push({ from: pos, to: end });
    return false;
  });
  const start = tr.steps.length;
  for (const range of ranges.reverse()) tr.delete(range.from, range.to);
  // Past a captioned object that went whole, the caret goes to what is left of the block the range
  // ends in, where the object stood.
  const mapping = tr.mapping.slice(start);
  const at = from < selected.from ? mapping.map(to, 1) : mapping.map(from, -1);
  return tr.setSelection(TextSelection.near(tr.doc.resolve(at)));
}

// A deletion in place, followed by `then`, noting how to make it again deleting text alone.
function inPlace(state: EditorState, range: DeletionRange, then: Again): Transaction {
  const again: Again = (tr) => then(deleteInPlace(tr, range, true));
  const tr = then(deleteInPlace(state.tr, range));
  agains.set(tr, again);
  return tr;
}

/**
 * The change a writer who suggests makes for a deletion in place: the same keys deleting the text
 * alone, which a suggestion strikes, never a block whole, whose deletion a suggestion would carry
 * out on a block of the writer's own pending insertion together with what it strikes; else the
 * change as it is.
 */
export function suggestedInPlace(tr: Transaction, state: EditorState): Transaction {
  const again = agains.get(tr);
  return again ? keepInputTiming(again(state.tr), tr) : tr;
}

// The selection's range when it is text whose ends stand in different homes, or null.
function crossing(state: EditorState): { from: number; to: number } | null {
  const { selection } = state;
  // A section selection replaces only its disjoint body ranges, keeping the section shells and chrome.
  if (selection.empty || !(selection instanceof TextSelection) || isSectionTextSelection(selection))
    return null;
  const { from, to } = selection;
  return crossesHomes(state.doc, from, to) ? { from, to } : null;
}

/** Enter at a crossing selection runs the normal split at its start, in the deletion's undo step. */
export function splitAcrossHomes(split: Command): Command {
  return (state, dispatch) => {
    const range = crossing(state);
    if (!range) return false;
    if (dispatch) {
      const tr = inPlace(state, { ...range, keepStart: true }, (change) => {
        const caret = EditorState.create({ doc: change.doc, selection: change.selection });
        const done = captureTransaction(split, caret);
        return done ? appendTransaction(change, done) : change;
      });
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

/** Deletes a selection whose ends stand in different homes of running text, without joining them. */
export const deleteAcrossHomes: Command = (state, dispatch) => {
  const range = crossing(state);
  if (!range) return false;
  dispatch?.(inPlace(state, range, (tr) => tr.scrollIntoView()));
  return true;
};

/** Delete selected text, keeping the two sides in their own containers. */
export const removeSelection = chainCommands(deleteAcrossHomes, deleteSelection);

// ProseMirror binds several keys to each deletion command, including the platform's word keys.
// Give every alias the same check before its ordinary deleteSelection can join across a box.
export const deleteAliases: KeyCommands = {};
for (const [key, command] of Object.entries(baseKeymap)) {
  if (command === baseKeymap.Backspace || command === baseKeymap.Delete)
    deleteAliases[key] = deleteAcrossHomes;
}

/** Puts a slice where a crossing selection started, once its text is deleted in place. */
export function replaceInPlace(state: EditorState, slice: Slice): Transaction | null {
  const range = crossing(state);
  if (!range) return null;
  return inPlace(state, { ...range, keepStart: slice.size > 0 }, (tr) =>
    tr.replaceSelection(slice).scrollIntoView(),
  );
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
  view.dispatch(inPlace(view.state, range, (tr) => tr.scrollIntoView().setMeta('uiEvent', 'cut')));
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
        view.dispatch(
          inPlace(view.state, { from, to, keepStart: text.length > 0 }, (tr) =>
            tr.insertText(text).scrollIntoView(),
          ),
        );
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
