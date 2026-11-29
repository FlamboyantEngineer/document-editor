// The editing commands a document's keys run beside ProseMirror's own: lists that join their
// neighbours, paragraph levels, a split that keeps the level, Select All over the body, clearing formatting and a page break.

import { autoJoin, splitBlock } from 'prosemirror-commands';
import type { Node as ProseMirrorNode, NodeType, ResolvedPos } from 'prosemirror-model';
import { wrapInList } from 'prosemirror-schema-list';
import {
  type Command,
  type EditorState,
  Selection,
  TextSelection,
  type Transaction,
} from 'prosemirror-state';
import {
  documentRegions,
  findTemplateSection,
  isSectionNode,
  MAX_PARAGRAPH_LEVEL,
  normalizeParagraphLevel,
  regionAt,
  type RegionKind,
  regionKind,
  resolveParagraphNumberingConfig,
  sectionAt,
  type TemplateFile,
  templateScopeStyles,
} from '../model/index.js';
import { isBodyParent, topLevelBlockEnd } from './block-place.js';
import { sameList } from './list-joins.js';

const CONTENT: ReadonlySet<RegionKind> = new Set(['content']);

/** Wraps the selection in a list, joined with a list of the same kind just before or after it. */
export function wrapInListAndJoin(listType: NodeType): Command {
  return autoJoin(wrapInList(listType), sameList);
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
  const section = findTemplateSection(template, sectionAt($pos)?.name ?? null);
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
    state.doc.nodesBetween(state.selection.from, state.selection.to, (node, pos, parent) => {
      if (node.type.name !== 'paragraph' || !isBodyParent(parent)) return true;
      if (!numbersParagraphs(resolved, state.doc.resolve(pos))) return false;
      applies = true;
      const level = normalizeParagraphLevel(node.attrs.paragraphLevel);
      const next = Math.max(1, Math.min(MAX_PARAGRAPH_LEVEL, level + direction));
      if (next !== level) {
        levels.set(pos, next);
        if (node.attrs.splitPartIndex != null && typeof node.attrs.dataId === 'string')
          parts.set(node.attrs.dataId, next);
      }
      return false;
    });
    if (!applies) return false;
    if (dispatch && levels.size) {
      const tr = state.tr;
      if (parts.size)
        state.doc.descendants((node, pos) => {
          if (node.type.name !== 'paragraph') return true;
          const next = parts.get(node.attrs.dataId as string);
          if (node.attrs.splitPartIndex != null && next !== undefined) levels.set(pos, next);
          return false;
        });
      for (const [pos, next] of levels) tr.setNodeAttribute(pos, 'paragraphLevel', next);
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

/** Splits the text block at the selection; a paragraph's new half keeps its level. */
export const splitBlockKeepingLevel: Command = (state, dispatch, view) => {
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

// The text blocks Select All takes: the region holding the selection when it is a header, footer
// or footnote area, else the body of every page.
function selectedTextblocks(state: EditorState): { pos: number; node: ProseMirrorNode }[] {
  const region = regionAt(state.selection.$from);
  if (region && region.kind !== 'content') return textblocksIn(region.node, region.pos + 1);
  return documentRegions(state.doc, CONTENT).flatMap((content) =>
    textblocksIn(content.node, content.pos + 1),
  );
}

/**
 * Selects the body of every page, from its first text block to its last, so neither the page
 * chrome nor a footnote area is taken in; in a header, footer or footnote area, that region's text
 * alone. A document without pages selects everything.
 */
export const selectBody: Command = (state, dispatch) => {
  const blocks = selectedTextblocks(state);
  const first = blocks[0];
  const last = blocks[blocks.length - 1];
  if (!first || !last || !state.doc.firstChild || !isSectionNode(state.doc.firstChild))
    return false;
  if (dispatch) {
    const to = last.pos + 1 + last.node.content.size;
    dispatch(state.tr.setSelection(TextSelection.create(state.doc, first.pos + 1, to)));
  }
  return true;
};

/** The marks clearing formatting removes; links, comments and suggestions are content. */
export const FORMATTING_MARKS = [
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
    if (empty) tr.setStoredMarks(marks.filter((mark) => !types.includes(mark.type)));
    for (const range of ranges)
      for (const type of types) tr.removeMark(range.$from.pos, range.$to.pos, type);
    if (paragraph) {
      for (const pos of headings) tr.setNodeMarkup(pos, paragraph, tr.doc.nodeAt(pos)?.attrs);
    }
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
  const onPage = $from.depth >= 1 && regionKind($from.node($from.depth - 1)) === 'content';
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
