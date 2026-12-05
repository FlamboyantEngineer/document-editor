// List commands keep each selected body separate, including when its blocks are already lists.
import type { Node, NodeRange, NodeType } from 'prosemirror-model';
import { wrapRangeInList } from 'prosemirror-schema-list';
import type { Command, EditorState, Transaction } from 'prosemirror-state';
import { pickIdentityAttrs } from '../model/schema/element-attributes.js';
import { isBoolean } from '../utils/value-guards.js';
import { isBodySelection } from './body-selection.js';

interface Group {
  from: number;
  to: number;
  list?: Node;
}

// Existing lists keep their items; consecutive other blocks can wrap together inside one body.
function listGroups(state: EditorState): Group[] {
  return state.selection.ranges.flatMap(({ $from }) => {
    const groups: Group[] = [];
    $from.parent.forEach((block, offset) => {
      const from = $from.pos + offset;
      const to = from + block.nodeSize;
      const last = groups.at(-1);
      if (block.type.name === 'bullet_list' || block.type.name === 'ordered_list')
        groups.push({ from, to, list: block });
      else if (last && !last.list) last.to = to;
      else groups.push({ from, to });
    });
    return groups;
  });
}

function listMatches(list: Node | undefined, type: NodeType, checklist: boolean): boolean {
  return (
    list?.type === type &&
    list.content.content.every((item) => isBoolean(item.attrs.checked) === checklist)
  );
}

/** Whether every selected body is made up of lists of the given kind. */
export function bodyListsMatch(state: EditorState, type: NodeType, checklist = false): boolean {
  return (
    isBodySelection(state.selection) &&
    state.selection.ranges.every(({ $from }) =>
      $from.parent.content.content.every((node) => listMatches(node, type, checklist)),
    )
  );
}

interface ListFormat {
  type: NodeType;
  checklist: boolean;
}

function changeList(tr: Transaction, pos: number, { type, checklist }: ListFormat): void {
  const list = tr.doc.nodeAt(pos);
  if (!list) return;
  if (list.type !== type) tr.setNodeMarkup(pos, type, pickIdentityAttrs(list.type, list.attrs));
  list.forEach((item, offset) => {
    const checked: unknown = checklist ? (item.attrs.checked ?? false) : null;
    if (item.attrs.checked !== checked) tr.setNodeAttribute(pos + 1 + offset, 'checked', checked);
  });
}

function wrapBlocks(tr: Transaction | null, blocks: NodeRange | null, format: ListFormat): boolean {
  if (!blocks || !wrapRangeInList(tr, blocks, format.type)) return false;
  if (tr && format.checklist) changeList(tr, blocks.start, format);
  return true;
}

/** Wraps selected blocks and converts existing lists as one transaction; a second checklist press clears their checks. */
export function wrapBodyLists(listType: NodeType, checklist = false): Command {
  return (state, dispatch) => {
    const groups = listGroups(state);
    const check = checklist && !groups.every(({ list }) => listMatches(list, listType, true));
    const format = { type: listType, checklist: check };
    const tr = dispatch ? state.tr : null;
    for (const { from, to, list } of groups.toReversed()) {
      if (list) {
        if (tr) changeList(tr, from, format);
      } else {
        const doc = tr?.doc ?? state.doc;
        const blocks = doc.resolve(from).blockRange(doc.resolve(to));
        if (!wrapBlocks(tr, blocks, format)) return false;
      }
    }
    if (tr?.docChanged && dispatch) dispatch(tr.scrollIntoView());
    return true;
  };
}

/** Lifts all the items of each selected top-level list when its toolbar button is pressed. */
export const liftBodyLists: Command = (state, dispatch) => {
  if (!isBodySelection(state.selection)) return false;
  const groups = listGroups(state);
  const tr = state.tr;
  for (const { from, to, list } of groups.toReversed()) {
    if (!list) return false;
    if (dispatch)
      tr.replaceWith(
        from,
        to,
        list.content.content.flatMap((item) => item.content.content),
      );
  }
  dispatch?.(tr.scrollIntoView());
  return true;
};
