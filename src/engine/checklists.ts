// Checklists: a bulleted list whose items carry a ticked or clear box (`checked` true or false on
// the list item). The writer makes one from the toolbar, a shortcut or by typing `[ ] `, ticks an
// item by clicking its box or with a shortcut, and Enter in an item adds a clear one.

import { autoJoin } from 'prosemirror-commands';
import type { Node as ProseMirrorNode, NodeType, ResolvedPos, Schema } from 'prosemirror-model';
import { splitListItem, wrapInList } from 'prosemirror-schema-list';
import {
  type Command,
  type EditorState,
  Plugin,
  PluginKey,
  type Transaction,
} from 'prosemirror-state';
import type { EditorProps } from 'prosemirror-view';
import { TASK_BOX_CLASS } from '../model/schema/core-nodes.js';
import { pickIdentityAttrs } from '../model/schema/element-attributes.js';
import { isElement, nodeOf } from '../utils/is-element.js';
import { isBoolean } from '../utils/value-guards.js';
import { bodyListsMatch, wrapBodyLists } from './body-list.js';
import { isBodySelection } from './body-selection.js';
import { sameList } from './list-joins.js';
import type { ShortcutId } from './shortcuts.js';

type ClickOn = Parameters<NonNullable<EditorProps['handleClickOn']>>;

/** Whether a list item is a checklist item, ticked or not. */
const isTaskItem = (node: ProseMirrorNode | null | undefined): boolean =>
  node?.type.name === 'list_item' && isBoolean(node.attrs.checked);

// The depth of the innermost list item around a position, or -1.
function itemDepth($pos: ResolvedPos): number {
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    if ($pos.node(depth).type.name === 'list_item') return depth;
  }
  return -1;
}

/** The innermost list item holding the selection's start, with its position, or null. */
function itemAtSelection(state: EditorState): { node: ProseMirrorNode; pos: number } | null {
  const { $from } = state.selection;
  const depth = itemDepth($from);
  return depth < 0 ? null : { node: $from.node(depth), pos: $from.before(depth) };
}

/** Whether the innermost list item holding the selection is a checklist item. */
export function isInChecklist(state: EditorState): boolean {
  const bullets = state.schema.nodes.bullet_list;
  return (
    Boolean(bullets && bodyListsMatch(state, bullets, true)) ||
    isTaskItem(itemAtSelection(state)?.node)
  );
}

// Sets `checked` on each item of the innermost list around the selection that `change` names.
function setChecked(
  tr: Transaction,
  list: { node: ProseMirrorNode; pos: number },
  checked: (item: ProseMirrorNode) => boolean | null,
): Transaction {
  list.node.forEach((item, offset) => {
    const value = checked(item);
    if (item.attrs.checked !== value) tr.setNodeAttribute(list.pos + 1 + offset, 'checked', value);
  });
  return tr;
}

// The innermost list around the selection, with its position.
function listAt($from: ResolvedPos): { node: ProseMirrorNode; pos: number } | null {
  const depth = itemDepth($from);
  if (depth < 1) return null;
  return { node: $from.node(depth - 1), pos: $from.before(depth - 1) };
}

/**
 * Makes the list around the selection a checklist, its items clear, or a checklist a plain
 * bulleted list again; outside a list, puts the selected blocks in a new checklist.
 */
export function toggleChecklist(bullets: NodeType): Command {
  // Mark the newly wrapped items before the new list joins its neighbors.
  const wrap = wrapInList(bullets);
  const wrapChecked: Command = (state, dispatch, view) =>
    wrap(
      state,
      dispatch &&
        ((tr) => {
          const list = listAt(tr.selection.$from);
          if (list) setChecked(tr, list, () => false);
          dispatch(tr);
        }),
      view,
    );
  const makeChecklist = autoJoin(wrapChecked, sameList);
  const body = wrapBodyLists(bullets, true);
  return (state, dispatch, view) => {
    if (isBodySelection(state.selection)) return body(state, dispatch, view);
    const list = listAt(state.selection.$from);
    if (list) {
      const isChecklist = isInChecklist(state);
      if (dispatch) {
        const tr = state.tr;
        if (list.node.type !== bullets)
          tr.setNodeMarkup(list.pos, bullets, pickIdentityAttrs(list.node.type, list.node.attrs));
        setChecked(tr, list, (item) =>
          isChecklist ? null : isBoolean(item.attrs.checked) ? item.attrs.checked : false,
        );
        dispatch(tr.scrollIntoView());
      }
      return true;
    }
    return makeChecklist(state, dispatch, view);
  };
}

/** Ticks or clears the checklist item at a position. */
function toggleItemAt(state: EditorState, pos: number): Transaction | null {
  const node = state.doc.nodeAt(pos);
  if (!node || !isTaskItem(node)) return null;
  return state.tr.setNodeAttribute(pos, 'checked', !node.attrs.checked);
}

/** Ticks or clears the checklist item holding the selection; false outside a checklist. */
export const toggleItemChecked: Command = (state, dispatch) => {
  const item = itemAtSelection(state);
  if (!item || !isTaskItem(item.node)) return false;
  const tr = toggleItemAt(state, item.pos);
  if (tr && dispatch) dispatch(tr);
  return Boolean(tr);
};

/** Enter in a checklist item: the item it adds is clear, whether the item split was ticked. */
export function splitChecklistItem(item: NodeType): Command {
  const split = splitListItem(item);
  const clearAfter = splitListItem(item, { checked: false });
  return (state, dispatch, view) => {
    if (!isInChecklist(state)) return split(state, dispatch, view);
    const { empty, $from } = state.selection;
    // At an item's start the new item is the empty one before the caret. Let the content
    // keep the original item's attributes just as it does for an ordinary list.
    if (!empty || $from.parentOffset || $from.index(-1) || !$from.parent.content.size)
      return clearAfter(state, dispatch, view);
    return split(
      state,
      dispatch && ((tr) => dispatch(tr.setNodeAttribute($from.before(-1), 'checked', false))),
      view,
    );
  };
}

/** A click on a checklist item's box ticks or clears it, in an editable document. */
export function createChecklists(): Plugin {
  return new Plugin({
    key: new PluginKey('checklists'),
    props: {
      handleClickOn(...[view, , node, nodePos, event]: ClickOn) {
        const target = nodeOf(event.target);
        const element = isElement(target) ? target : null;
        if (!isTaskItem(node) || !element?.closest(`.${TASK_BOX_CLASS}`)) return false;
        if (!view.editable) return true;
        const tr = toggleItemAt(view.state, nodePos);
        if (tr) view.dispatch(tr);
        return true;
      },
    },
  });
}

/** The checklist commands the schema allows, by shortcut id. */
export function checklistCommands(schema: Schema): Partial<Record<ShortcutId, Command>> {
  const bullets = schema.nodes.bullet_list;
  return bullets && schema.nodes.list_item
    ? { checklist: toggleChecklist(bullets), 'check-item': toggleItemChecked }
    : {};
}
