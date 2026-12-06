// What the context menu opens on: the position under the pointer or at the caret, with what is
// there, as the editor's own groups and the host's providers read it.

import type { Mark, Node as ProseMirrorNode } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import { objectBlockAt } from '../../engine/block-commands.js';
import {
  findProofingIssueAt,
  isAnyEmbed,
  isPositionLocked,
  type ProofingIssueAt,
} from '../../engine/index.js';
import { listSuggestions, type Suggestion } from '../../engine/suggestion-decisions.js';
import { isString } from '../../utils/value-guards.js';

/** The kinds of place the editor tells apart; a host's own node types are named by their type. */
export type ContextKind =
  | 'text'
  | 'table-cell'
  | 'figure'
  | 'code'
  | 'math'
  | 'contents'
  | 'script'
  | 'footnote'
  | 'link'
  | 'reference'
  | 'embed'
  | (string & {});

/** What the context menu opens on. */
export interface ContextTarget {
  /** The position under the pointer, or the caret's. */
  readonly pos: number;
  readonly kind: ContextKind;
  /** The innermost node there that is not text: an inline atom, or the block holding it. */
  readonly node: ProseMirrorNode | null;
  readonly nodePos: number | null;
  /** The marks of the text there. */
  readonly marks: readonly Mark[];
  /** The id of the innermost element there that has one. */
  readonly elementId: string | null;
  /** The cell's row and column, from 0, in a table. */
  readonly tableCell: { readonly row: number; readonly column: number } | null;
  readonly proofingIssue: ProofingIssueAt | null;
  /**
   * Whether the pointer is on a proofing issue's mark; from the keyboard, whether the caret is in
   * an issue. The proofing entries show only there.
   */
  readonly proofingMark: boolean;
  readonly suggestion: Suggestion | null;
  /** Whether the writer can edit the document now. */
  readonly editable: boolean;
  /** Whether the position is locked (`createEditLock`). */
  readonly locked: boolean;
  /**
   * The embed there: an inline one at the position, or the block one holding it, as in a table it
   * holds, where a host offers its own entries, such as taking an update or opening the source.
   */
  readonly embed: { readonly pos: number; readonly node: ProseMirrorNode } | null;
}

const OBJECT_KINDS = new Map<string, ContextKind>([
  ['figure', 'figure'],
  ['code_block', 'code'],
  ['linked_code_block', 'code'],
  ['math_display', 'math'],
  ['toc_block', 'contents'],
  ['script_block', 'script'],
]);

const INLINE_KINDS = new Map<string, ContextKind>([
  ['footnote_reference', 'footnote'],
  ['math_inline', 'math'],
  ['embed_inline', 'embed'],
]);

const MARK_KINDS = new Map<string, ContextKind>([
  ['link', 'link'],
  ['reference', 'reference'],
]);

function tableCellAt(state: EditorState, pos: number) {
  const $pos = state.doc.resolve(pos);
  for (let depth = $pos.depth; depth > 2; depth -= 1) {
    const name = $pos.node(depth).type.name;
    if (name !== 'table_cell' && name !== 'table_header') continue;
    return { row: $pos.index(depth - 2), column: $pos.index(depth - 1) };
  }
  return null;
}

// The inline embed at a position, or the block embed holding it.
function embedThere(state: EditorState, pos: number): ContextTarget['embed'] {
  const atom = state.doc.nodeAt(pos);
  if (atom && isAnyEmbed(atom)) return { pos, node: atom };
  const $pos = state.doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    if (isAnyEmbed($pos.node(depth))) return { pos: $pos.before(depth), node: $pos.node(depth) };
  }
  return null;
}

function elementIdAt(state: EditorState, pos: number): string | null {
  const $pos = state.doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const id = $pos.node(depth).attrs.dataId as unknown;
    if (isString(id) && id) return id;
  }
  return null;
}

// The innermost node at a position that is not text, with its position and its kind.
function placeAt(state: EditorState, pos: number) {
  const { doc, selection } = state;
  const atom = doc.nodeAt(pos);
  if (atom && atom.isInline && !atom.isText) {
    return { node: atom, nodePos: pos, kind: INLINE_KINDS.get(atom.type.name) ?? atom.type.name };
  }
  const object = objectBlockAt(selection);
  const objectNode = object === null ? null : doc.nodeAt(object);
  if (object !== null && objectNode && OBJECT_KINDS.get(objectNode.type.name)) {
    return { node: objectNode, nodePos: object, kind: OBJECT_KINDS.get(objectNode.type.name) };
  }
  const $pos = doc.resolve(pos);
  const depth = $pos.depth;
  return {
    node: depth > 0 ? $pos.node(depth) : null,
    nodePos: depth > 0 ? $pos.before(depth) : null,
    kind: null,
  };
}

/** What the context menu opens on at a position of a state. */
export function resolveContextTarget(
  state: EditorState,
  pos: number,
  editable: boolean,
): ContextTarget {
  const at = Math.max(0, Math.min(pos, state.doc.content.size));
  const marks = state.doc.resolve(at).marks();
  const tableCell = tableCellAt(state, at);
  const place = placeAt(state, at);
  const markKind = marks.map((mark) => MARK_KINDS.get(mark.type.name)).find(Boolean);
  const kind = place.kind ?? markKind ?? (tableCell ? 'table-cell' : 'text');
  const issue = findProofingIssueAt(state, at);
  return {
    pos: at,
    kind,
    node: place.node,
    nodePos: place.nodePos,
    marks,
    elementId: elementIdAt(state, at),
    tableCell,
    proofingIssue: issue,
    proofingMark: issue !== null,
    suggestion: listSuggestions(state.doc).find((each) => each.from <= at && at <= each.to) ?? null,
    editable,
    locked: isPositionLocked(state, at),
    embed: embedThere(state, at),
  };
}
