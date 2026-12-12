// The editing commands a document's keys run beside ProseMirror's own: lists that join their
// neighbours, paragraph levels, a split that keeps the level, Select All over the body, clearing formatting and a page break.

import { autoJoin, chainCommands, newlineInCode, splitBlock } from 'prosemirror-commands';
import type { Node as ProseMirrorNode, NodeType, ResolvedPos } from 'prosemirror-model';
import { wrapInList } from 'prosemirror-schema-list';
import { type Command, Selection, TextSelection, type Transaction } from 'prosemirror-state';
import {
  findRegionAt,
  findSectionAt,
  findTemplateSection,
  getRegionKind,
  resolveParagraphNumberingConfig,
  type TemplateFile,
} from '../model/index.js';
import { MAX_PARAGRAPH_LEVEL, paragraphLevelOf } from '../model/schema/element-attributes.js';
import { templateScopeStyles } from '../model/templates/template-properties.js';
import { isMissing, isString } from '../utils/value-guards.js';
import { isBodyParent, topLevelBlockEnd } from './block-place.js';
import { wrapBodyLists } from './body-list.js';
import { createBodySelection, isBodySelection } from './body-selection.js';
import { splitAcrossHomes } from './delete-in-place.js';
import { sameList } from './list-joins.js';
import { visitSelectedNodes } from './selected-nodes.js';

/** Wraps the selection in a list, joined with a list of the same kind just before or after it. */
export function wrapInListAndJoin(listType: NodeType): Command {
  const wrap = autoJoin(wrapInList(listType), sameList);
  const body = wrapBodyLists(listType);
  return (state, dispatch, view) =>
    (isBodySelection(state.selection) ? body : wrap)(state, dispatch, view);
}

/** Backspace at the start of an empty list item removes the item. */
export const deleteEmptyListItem: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty || $from.parentOffset !== 0 || $from.depth < 2) return false;
  const item = $from.node(-1);
  if (item.type.name !== 'list_item' || item.childCount !== 1 || $from.parent.content.size !== 0)
    return false;
  if (dispatch) {
    const start = $from.before(-1);
    const list = $from.node(-2);
    const index = $from.index(-2);
    const tr = state.tr.delete(start, $from.after(-1));
    if (list.childCount > 1) {
      const pos = Math.min(index > 0 ? start - 1 : start, tr.doc.content.size);
      tr.setSelection(Selection.near(tr.doc.resolve(pos), index > 0 ? -1 : 1));
    }
    dispatch(tr.scrollIntoView());
  }
  return true;
};

// Whether the template numbers paragraphs where a position is.
function numbersParagraphs(template: TemplateFile, $pos: ResolvedPos): boolean {
  const section = findTemplateSection(template, findSectionAt($pos)?.name ?? null);
  const { paragraph } = templateScopeStyles(template, section);
  return (resolveParagraphNumberingConfig(paragraph).styleConfig?.levels.length ?? 0) > 0;
}

/**
 * Moves the selected top-level paragraphs one level deeper (1) or shallower (-1), where the
 * template numbers paragraphs. The parts of a split paragraph keep one level.
 */
export function changeParagraphLevel(direction: 1 | -1, template: () => TemplateFile): Command {
  return (state, dispatch) => {
    const resolved = template();
    const levels = new Map<number, number>();
    const parts = new Map<string, number>();
    let applies = false;
    visitSelectedNodes(state, (node, pos, parent) => {
      if (node.type.name !== 'paragraph' || !isBodyParent(parent)) return true;
      if (!numbersParagraphs(resolved, state.doc.resolve(pos))) return false;
      applies = true;
      const level = paragraphLevelOf(node);
      const next = Math.max(1, Math.min(MAX_PARAGRAPH_LEVEL, level + direction));
      if (next !== level) {
        levels.set(pos, next);
        if (!isMissing(node.attrs.splitPartIndex) && isString(node.attrs.dataId))
          parts.set(node.attrs.dataId, next);
      }
      return false;
    });
    if (!applies) return false;
    if (dispatch && levels.size) {
      const tr = state.tr;
      if (parts.size)
        state.doc.descendants((node, pos, parent) => {
          if (node.type.name !== 'paragraph' || !isBodyParent(parent)) return true;
          const id: unknown = node.attrs.dataId;
          const next = isString(id) ? parts.get(id) : undefined;
          if (!isMissing(node.attrs.splitPartIndex) && next !== undefined) levels.set(pos, next);
          return false;
        });
      for (const [pos, next] of levels) tr.setNodeAttribute(pos, 'paragraphLevel', next);
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

/** Splits the text block at the selection; a paragraph's new half keeps its level. */
const splitBlockKeepingLevel: Command = (state, dispatch, view) => {
  const source = state.selection.$from.parent;
  if (source.type.name !== 'paragraph' || !dispatch) return splitBlock(state, dispatch, view);
  const level: unknown = source.attrs.paragraphLevel;
  return splitBlock(
    state,
    (tr) => {
      const { $from } = tr.selection;
      if ($from.parent.type.name === 'paragraph' && $from.depth > 0) {
        tr.setNodeMarkup($from.before(), null, { ...$from.parent.attrs, paragraphLevel: level });
      }
      dispatch(tr);
    },
    view,
  );
};

/** Over a selection into another container, Enter keeps the split in the first container. */
export function splitAtSelection(splitItem: Command): Command {
  const atCaret = chainCommands(newlineInCode, splitItem, splitBlockKeepingLevel);
  return chainCommands(splitAcrossHomes(atCaret), splitBlockKeepingLevel);
}

// The text blocks inside a node, each with where it starts, `at` being where the node's content starts.
function textblocksIn(node: ProseMirrorNode, at: number): { pos: number; node: ProseMirrorNode }[] {
  const blocks: { pos: number; node: ProseMirrorNode }[] = [];
  node.descendants((child, pos) => {
    if (child.isInline) return false;
    if (child.isTextblock) blocks.push({ pos: at + pos, node: child });
    return !child.isTextblock;
  });
  return blocks;
}

/** Selects the active header, footer or footnote area, or every page's body. */
export const selectBody: Command = (state, dispatch) => {
  const region = findRegionAt(state.selection.$from);
  if (region && region.kind !== 'content') {
    const blocks = textblocksIn(region.node, region.pos + 1);
    const first = blocks[0];
    const last = blocks.at(-1);
    if (!first || !last) return true;
    if (dispatch)
      dispatch(
        state.tr.setSelection(
          TextSelection.create(state.doc, first.pos + 1, last.pos + 1 + last.node.content.size),
        ),
      );
    return true;
  }
  const selection = createBodySelection(state.doc);
  if (!selection) return false;
  if (dispatch) dispatch(state.tr.setSelection(selection));
  return true;
};

/** The marks clearing formatting removes; links, comments and suggestions are content. */
const FORMATTING_MARKS = [
  'strong',
  'em',
  'underline',
  'strike',
  'superscript',
  'subscript',
  'code',
] as const;

/**
 * Removes character formatting from the selection, or from the marks the caret types with, and
 * turns headings back into paragraphs.
 */
export const clearFormatting: Command = (state, dispatch) => {
  const types = FORMATTING_MARKS.flatMap((name) => state.schema.marks[name] ?? []);
  const paragraph = state.schema.nodes.paragraph;
  const { empty, $from, ranges } = state.selection;
  const headings: number[] = [];
  if (empty) {
    if ($from.parent.type.name === 'heading') headings.push($from.before());
  } else {
    for (const range of ranges) {
      state.doc.nodesBetween(range.$from.pos, range.$to.pos, (node, pos) => {
        if (node.type.name === 'heading') headings.push(pos);
      });
    }
  }
  const marks = state.storedMarks ?? $from.marks();
  const formatted = empty
    ? types.some((type) => type.isInSet(marks))
    : ranges.some((range) =>
        types.some((type) => state.doc.rangeHasMark(range.$from.pos, range.$to.pos, type)),
      );
  if (!formatted && !headings.length) return false;
  if (dispatch) {
    const tr = state.tr;
    for (const range of ranges)
      for (const type of types) tr.removeMark(range.$from.pos, range.$to.pos, type);
    if (paragraph) {
      for (const pos of headings) tr.setNodeMarkup(pos, paragraph, tr.doc.nodeAt(pos)?.attrs);
    }
    // Changing the block type clears the transaction's stored typing marks.
    if (empty) tr.setStoredMarks(marks.filter((mark) => !types.includes(mark.type)));
    dispatch(tr.scrollIntoView());
  }
  return true;
};

/** Inserts a page break after the top-level block holding the selection. */
export const insertPageBreak: Command = (state, dispatch) => {
  const { page_break: pageBreak, paragraph } = state.schema.nodes;
  if (!pageBreak || !paragraph) return false;
  const { $from, empty } = state.selection;
  // In a text block on its own on the page, the break goes at the caret, splitting the block.
  const onPage = $from.depth >= 1 && getRegionKind($from.node($from.depth - 1)) === 'content';
  if (empty && onPage && $from.parent.isTextblock) {
    if (dispatch) {
      const tr = state.tr;
      if ($from.parentOffset > 0) tr.split($from.pos);
      const at = $from.parentOffset > 0 ? tr.mapping.map($from.pos) - 1 : $from.before();
      tr.insert(at, pageBreak.create());
      tr.setSelection(TextSelection.near(tr.doc.resolve(at + 2)));
      dispatch(tr.scrollIntoView());
    }
    return true;
  }
  const at = topLevelBlockEnd($from);
  if (at === null) return false;
  if (dispatch) {
    const tr: Transaction = state.tr.insert(at, pageBreak.create());
    const after = at + 1;
    const next = tr.doc.resolve(after).nodeAfter;
    if (!next?.isTextblock) tr.insert(after, paragraph.create());
    tr.setSelection(TextSelection.near(tr.doc.resolve(after + 1)));
    dispatch(tr.scrollIntoView());
  }
  return true;
};
