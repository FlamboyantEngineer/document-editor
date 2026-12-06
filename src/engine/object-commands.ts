// Inserting and changing the document's objects: code blocks and linked code, inline and display
// math, figures, lists of contents and special characters. A new block goes in place of the empty
// paragraph holding the caret, or after the top-level block holding it (`findNewBlockRange`).

import type { Node as ProseMirrorNode, NodeType } from 'prosemirror-model';
import { type Command, type EditorState, NodeSelection, TextSelection } from 'prosemirror-state';
import { CAPTION_HOLDER_TYPES, createFigure } from '../model/schema/caption-content.js';
import { normalizeCaptionText } from '../model/schema/caption-text.js';
import { safeHref } from '../model/schema/dom-attributes.js';
import { isNumber } from '../utils/value-guards.js';
import { isBodySelection } from './body-selection.js';
import { keepNodeSelected } from './caption-editing.js';
import { inlineCommandSelection } from './inline-command-selection.js';
import { visitSelectedNodes } from './selected-nodes.js';
import { findNewBlockRange } from './tables.js';

// Inserts a block where a new block goes, then places the caret as `caret` asks.
function insertBlock(node: ProseMirrorNode, caret: 'inside' | 'select' = 'inside'): Command {
  return (state, dispatch) => {
    const range = findNewBlockRange(state);
    if (!range) return false;
    if (dispatch) {
      const tr = state.tr.replaceWith(range.from, range.to, node);
      tr.setSelection(
        caret === 'select' && NodeSelection.isSelectable(node)
          ? NodeSelection.create(tr.doc, range.from)
          : TextSelection.near(tr.doc.resolve(range.from + 1)),
      );
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

/** The innermost node of a type holding, or selected at, the selection. */
export function nodeAtSelection(state: EditorState, types: readonly string[]) {
  const { selection } = state;
  const found = (node: ProseMirrorNode, pos: number) => {
    // A table or a code block is found through the node holding it and its caption, too.
    const object = CAPTION_HOLDER_TYPES.has(node.type.name) ? node.lastChild : null;
    if (object && node.firstChild && types.includes(object.type.name)) {
      return { node: object, pos: pos + 1 + node.firstChild.nodeSize };
    }
    return types.includes(node.type.name) ? { node, pos } : null;
  };
  if (selection instanceof NodeSelection) {
    const selected = found(selection.node, selection.from);
    if (selected) return selected;
  }
  const { $from } = selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const inside = found($from.node(depth), $from.before(depth));
    if (inside) return inside;
  }
  return null;
}

/** Sets the language of the code block or linked code holding, or selected at, the selection. */
export function setCodeLanguage(language: string): Command {
  return (state, dispatch) => {
    const found = nodeAtSelection(state, ['code_block', 'linked_code_block']);
    if (!found) return false;
    if (found.node.attrs.language === language) return false;
    dispatch?.(state.tr.setNodeMarkup(found.pos, undefined, { ...found.node.attrs, language }));
    return true;
  };
}

/** The code a linked code block shows, from the source a URL names. */
export interface LinkedCode {
  readonly url: string;
  readonly code: string;
  readonly language?: string | undefined;
  /** The number of the source's first line it shows. Defaults to 1. */
  readonly startLine?: number | undefined;
}

/** Inserts linked code where a new block goes, or changes the linked code selected. */
export function setLinkedCode(linked: LinkedCode): Command {
  return (state, dispatch) => {
    const type = state.schema.nodes.linked_code_block;
    if (!type) return false;
    const attrs = {
      url: linked.url,
      code: linked.code,
      language: linked.language ?? 'plaintext',
      startLine: linked.startLine ?? 1,
    };
    const found = nodeAtSelection(state, ['linked_code_block']);
    if (!found) return insertBlock(type.create(attrs), 'select')(state, dispatch);
    dispatch?.(state.tr.setNodeMarkup(found.pos, undefined, { ...found.node.attrs, ...attrs }));
    return true;
  };
}

const mathType = (state: EditorState, display: boolean): NodeType | undefined =>
  state.schema.nodes[display ? 'math_display' : 'math_inline'];

/**
 * Inserts math written as LaTeX: inline at the selection, which it replaces, or as a block where a
 * new block goes; the math is selected after.
 */
export function insertMath(latex: string, { display = false } = {}): Command {
  return (state, dispatch) => {
    const type = mathType(state, display);
    if (!type || !latex.trim()) return false;
    const node = type.create(null, state.schema.text(latex));
    if (display) return insertBlock(node, 'select')(state, dispatch);
    if (dispatch) {
      const tr = state.tr.replaceSelectionWith(node, false);
      // A body starts before its blocks; the inline replacement is inside its new paragraph.
      const pos = isBodySelection(state.selection)
        ? state.selection.from + 1
        : tr.mapping.map(state.selection.from, -1);
      tr.setSelection(NodeSelection.create(tr.doc, pos));
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

/** Sets the LaTeX of the math selected; an empty one deletes it. */
export function setMathSource(latex: string): Command {
  return (state, dispatch) => {
    const found = nodeAtSelection(state, ['math_inline', 'math_display']);
    if (!found) return false;
    if (dispatch) {
      const end = found.pos + found.node.nodeSize;
      const tr = latex.trim()
        ? state.tr.replaceWith(found.pos + 1, end - 1, state.schema.text(latex))
        : state.tr.delete(found.pos, end);
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

/** Turns the math selected from inline into a block, or from a block into inline math. */
export const convertMath: Command = (state, dispatch) => {
  const found = nodeAtSelection(state, ['math_inline', 'math_display']);
  if (!found) return false;
  const display = found.node.type.name === 'math_inline';
  const latex = found.node.textContent;
  const type = mathType(state, display);
  const paragraph = state.schema.nodes.paragraph;
  if (!type || !paragraph || !latex) return false;
  // Display math goes after the inline math's block, and inline math in a paragraph where the
  // block was: refused where the container takes no such block, as a footnote's text.
  const $at = state.doc.resolve(found.pos);
  const depth = display ? $at.depth - 1 : $at.depth;
  if (depth < 0) return false;
  const container = $at.node(depth);
  const index = display ? $at.indexAfter(depth) : $at.index(depth);
  const takes = display ? type : paragraph;
  if (!container.canReplaceWith(index, display ? index : index + 1, takes)) return false;
  if (dispatch) {
    const end = found.pos + found.node.nodeSize;
    const tr = state.tr.delete(found.pos, end);
    const node = type.create(null, state.schema.text(latex));
    if (display) {
      const after = tr.doc.resolve(found.pos).after(tr.doc.resolve(found.pos).depth);
      tr.insert(after, node);
      tr.setSelection(NodeSelection.create(tr.doc, after));
    } else {
      tr.replaceWith(found.pos, found.pos, paragraph.create(null, node));
      tr.setSelection(NodeSelection.create(tr.doc, found.pos + 1));
    }
    dispatch(tr.scrollIntoView());
  }
  return true;
};

/** A figure to insert: an image or a diagram stored as an asset, or an image by URL. */
export interface FigureSource {
  /** `image` (the default) or `diagram`. */
  readonly figureType?: 'image' | 'diagram' | undefined;
  readonly src?: string | undefined;
  readonly fileAssetId?: string | undefined;
  readonly snapshotId?: string | undefined;
  readonly alt?: string | undefined;
  readonly caption?: string | undefined;
  /** In CSS pixels: a new figure needs both, as every figure has a size (DOCE-SCHEMA-3.14). */
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  /** How it sits across the content width; null for the template's default. */
  readonly objectLayout?: 'left' | 'center' | 'right' | 'fit' | null | undefined;
}

// The stored layout of an object: `fit` is stored as fitting the page's width.
export const storedLayout = (layout: 'left' | 'center' | 'right' | 'fit' | null | undefined) =>
  layout === 'fit' ? 'fit-page-width' : layout;

// A figure source's attributes, leaving out those it does not give.
function figureAttrs(source: FigureSource) {
  return Object.fromEntries(
    Object.entries({
      figureType: source.figureType,
      src: source.src,
      fileAssetId: source.fileAssetId,
      snapshotId: source.snapshotId,
      alt: source.alt,
      width: source.width,
      height: source.height,
      objectLayout: storedLayout(source.objectLayout),
    }).filter(([, value]) => value !== undefined),
  );
}

const isSize = (value: number | undefined) =>
  isNumber(value) && Number.isFinite(value) && value > 0;

/**
 * Inserts a new figure where a new block goes, after the figure selected when one is; it is
 * selected after, so several inserted in turn follow one another. A source without a width and a
 * height inserts nothing.
 */
export function insertFigure(source: FigureSource): Command {
  return (state, dispatch) => {
    if (!isSize(source.width) || !isSize(source.height)) return false;
    const figure = createFigure(state.schema, figureAttrs(source), source.caption ?? '');
    if (!figure) return false;
    return insertBlock(figure, 'select')(state, dispatch);
  };
}

/** Changes the figure selected, or else inserts one (`insertFigure`); it is selected after. */
export function setFigure(source: FigureSource): Command {
  return (state, dispatch, view) => {
    const found = nodeAtSelection(state, ['figure']);
    if (!found) return insertFigure(source)(state, dispatch, view);
    const attrs = { ...found.node.attrs, ...figureAttrs(source) };
    if (!dispatch) return true;
    const tr = keepNodeSelected(state.tr.setNodeMarkup(found.pos, undefined, attrs), state);
    const caption = found.node.firstChild;
    // A caption given changed replaces the caption's text; its footnotes and other content go too.
    const text = source.caption === undefined ? null : normalizeCaptionText(source.caption);
    if (text !== null && caption && normalizeCaptionText(caption.textContent) !== text) {
      const from = found.pos + 2;
      tr.replaceWith(from, from + caption.content.size, text ? state.schema.text(text) : []);
      tr.setSelection(NodeSelection.create(tr.doc, found.pos));
    }
    dispatch(tr);
    return true;
  };
}

/** Inserts a list of contents of a kind, such as `toc` or `figures`, where a new block goes. */
export function insertContents(kind = 'toc', depth?: number): Command {
  return (state, dispatch) => {
    const type = state.schema.nodes.toc_block;
    if (!type) return false;
    const attrs = depth ? { tocType: kind, minLevel: depth } : { tocType: kind };
    return insertBlock(type.create(attrs), 'select')(state, dispatch);
  };
}

// Inline editing commands can type into a textblock or replace the document's selected bodies.
const takesInlineText = (state: EditorState) =>
  state.selection.$from.parent.inlineContent || isBodySelection(state.selection);

/** Types a character, such as a symbol from a picker, in the formatting at the caret. */
export function insertCharacter(character: string): Command {
  return (state, dispatch) => {
    if (!character || !takesInlineText(state)) return false;
    if (dispatch) {
      const marks = state.storedMarks ?? inlineCommandSelection(state.selection).$from.marks();
      const tr = state.tr.replaceSelectionWith(state.schema.text(character, marks), false);
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

/** A link in the document: the text that carries it, and its address. */
export interface LinkRange {
  readonly from: number;
  readonly to: number;
  readonly href: string;
}

/**
 * The link at a position, the caret's by default: the text around it that carries the same link
 * mark; null outside a link.
 */
export function linkRangeAt(state: EditorState, at = state.selection.from): LinkRange | null {
  const type = state.schema.marks.link;
  const $from = state.doc.resolve(at);
  if (!type) return null;
  const mark = type.isInSet($from.marks()) ?? type.isInSet($from.nodeAfter?.marks ?? []);
  if (!mark) return null;
  // The runs of text carrying the mark, the one holding the caret kept.
  let run: { from: number; to: number } | null = null;
  let hit: { from: number; to: number } | null = null;
  let pos = $from.start();
  $from.parent.forEach((child) => {
    const end = pos + child.nodeSize;
    if (!mark.isInSet(child.marks)) run = null;
    else if (run) run.to = end;
    else run = { from: pos, to: end };
    if (run && !hit && run.from <= $from.pos && $from.pos <= end) hit = run;
    pos = end;
  });
  return hit
    ? { ...(hit as { from: number; to: number }), href: String(mark.attrs.href ?? '') }
    : null;
}

/** The address of the link at the selection, or null. */
export function linkAt(state: EditorState): string | null {
  const type = state.schema.marks.link;
  if (!type) return null;
  if (state.selection.empty) return linkRangeAt(state)?.href ?? null;
  let href: string | null = null;
  visitSelectedNodes(state, (node) => {
    const mark = node.isText ? type.isInSet(node.marks) : undefined;
    if (mark && href === null) href = String(mark.attrs.href ?? '');
  });
  return href;
}

/**
 * Links the selected text to an address, or the link at the caret; at a caret outside a link it
 * types the address, linked. An empty address removes the link, and an address a link may not
 * hold is refused.
 */
export function setLink(href: string): Command {
  const address = href.trim();
  // Reject an address the schema cannot store before applying it to any selected range.
  if (address && safeHref(address) === null) return () => false;
  return (state, dispatch) => {
    const type = state.schema.marks.link;
    if (!type || !takesInlineText(state)) return false;
    const { empty } = state.selection;
    const link = empty ? linkRangeAt(state) : null;
    if (!address && empty && !link) return false;
    if (!dispatch) return true;
    const tr = state.tr;
    if (empty && !link) {
      // Typed with its link in one step: suggest mode records an insertion, but has no
      // formatting to record for a mark set on text the same change typed, and drops it.
      const { from, $from } = state.selection;
      const marks = type.create({ href: address }).addToSet(tr.storedMarks ?? $from.marks());
      tr.replaceWith(from, from, state.schema.text(address, marks));
    } else {
      const ranges = link
        ? [link]
        : state.selection.ranges.map(({ $from, $to }) => ({ from: $from.pos, to: $to.pos }));
      for (const { from, to } of ranges) {
        tr.removeMark(from, to, type);
        if (address) tr.addMark(from, to, type.create({ href: address }));
      }
    }
    dispatch(tr.scrollIntoView());
    return true;
  };
}
