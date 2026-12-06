// The comment the reader is starting: its range drawn as a draft anchor, a decoration that follows
// the text through edits but is not stored, until the host's comment store keeps the thread and
// the anchor becomes the document's (`comment_highlight`). Without a selection, a comment starts
// on the text block holding the caret; a cell selection starts it on each selected cell.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import {
  type Command,
  type EditorState,
  Plugin,
  PluginKey,
  TextSelection,
  type Transaction,
} from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { isFields, isString } from '../utils/value-guards.js';
import {
  anchorCommentRanges,
  type AnchorOptions,
  type CommentRange,
  getSelectionRanges,
  holdsCommentable,
  isCommentableObject,
  outOfHistory,
} from './comments.js';

/** An inline object a comment is about on its own: what kind it is, and its label. */
export interface QuotedObject {
  readonly kind: 'equation' | 'picture' | 'mention' | 'object';
  /** An equation's LaTeX, a picture's description, a mention's name, another object's text. */
  readonly label: string;
}

// What kind of object an inline node is, with its label.
function quotedObject(node: ProseMirrorNode): QuotedObject {
  const attr = (name: string) => {
    const value: unknown = node.attrs[name];
    return isString(value) ? value : '';
  };
  if (node.type.name === 'math_inline') return { kind: 'equation', label: node.textContent };
  if (node.type.name === 'image') return { kind: 'picture', label: attr('alt') };
  if (node.type.name === 'mention') return { kind: 'mention', label: attr('label') };
  return { kind: 'object', label: node.textContent || (node.type.spec.leafText?.(node) ?? '') };
}

// An object quoted by its label, a mention as the chip shows it.
const quoteByLabel = ({ kind, label }: QuotedObject) => (kind === 'mention' ? `@${label}` : label);

// The quote of a range holding inline objects and no text of its own, each object quoted; else
// null, and the range is quoted by its text.
function objectsAlone(
  doc: ProseMirrorNode,
  { from, to }: CommentRange,
  quote: (object: QuotedObject) => string,
): string | null {
  const objects: string[] = [];
  let text = false;
  doc.nodesBetween(from, to, (node, pos) => {
    if (isCommentableObject(node)) {
      objects.push(quote(quotedObject(node)));
      return false;
    }
    text ||=
      node.isText && (node.text ?? '').slice(Math.max(from - pos, 0), to - pos).trim() !== '';
    return !text;
  });
  return !text && objects.length > 0 ? objects.join(' ') : null;
}

/** The comment being started: its thread id and its ranges, from the first's start to the last's end. */
export interface CommentDraft {
  readonly id: string;
  readonly from: number;
  readonly to: number;
  readonly ranges: readonly CommentRange[];
}

const draftKey = new PluginKey<CommentDraft | null>('comment-draft');

type DraftMeta = { readonly start: CommentDraft } | { readonly clear: true };

// What the draft's commands set on a transaction.
const isDraftMeta = (value: unknown): value is DraftMeta =>
  isFields(value) && (isFields(value.start) || value.clear === true);

// The ranges a comment starts on: the selected text, or the caret's text block.
function draftRanges(state: EditorState): CommentRange[] {
  const { empty, $from } = state.selection;
  if (!empty) return getSelectionRanges(state);
  const block = { from: $from.start(), to: $from.end() };
  if (!$from.parent.isTextblock || !holdsCommentable(state.doc, block)) return [];
  return [block];
}

const draftOf = (id: string, ranges: readonly CommentRange[]): CommentDraft | null => {
  const [first] = ranges;
  const last = ranges.at(-1);
  return first && last ? { id, from: first.from, to: last.to, ranges } : null;
};

/** The comment the reader is starting, or null. */
export function commentDraft(state: EditorState): CommentDraft | null {
  return draftKey.getState(state) ?? null;
}

/** Whether a change starts a comment draft. */
export function startsCommentDraft(tr: Transaction): boolean {
  const meta: unknown = tr.getMeta(draftKey);
  return isDraftMeta(meta) && 'start' in meta;
}

/**
 * Whether a comment may start at the selection: on selected text or inline objects, or the caret's
 * text block when it holds text; never in an empty one.
 */
export const canStartComment = (state: EditorState): boolean =>
  Boolean(state.schema.marks.comment_highlight) && draftRanges(state).length > 0;

/** Starts a comment thread on the selected text, or the caret's text block, as a draft. */
export function startCommentDraft(id: string): Command {
  return (state, dispatch) => {
    const draft = draftOf(id, draftRanges(state));
    if (!draft || !state.schema.marks.comment_highlight) return false;
    const meta: DraftMeta = { start: draft };
    // The draft draws the text it is on; the selection gives way to a caret at its end, so the
    // same text offers a further thread once this one is kept.
    const caret = TextSelection.create(state.doc, draft.to);
    dispatch?.(state.tr.setMeta(draftKey, meta).setSelection(caret));
    return true;
  };
}

/** Forgets the comment being started. */
export const clearCommentDraft: Command = (state, dispatch) => {
  if (!commentDraft(state)) return false;
  const meta: DraftMeta = { clear: true };
  dispatch?.(state.tr.setMeta(draftKey, meta));
  return true;
};

/** Anchors the comment being started in the document, once its thread is kept. */
export function commitCommentDraft(id: string, options: AnchorOptions = {}): Command {
  return (state, dispatch) => {
    const draft = commentDraft(state);
    if (draft?.id !== id) return false;
    const tr = state.tr;
    if (!anchorCommentRanges(tr, { thread: id, ranges: draft.ranges }, options)) return false;
    const meta: DraftMeta = { clear: true };
    dispatch?.(outOfHistory(tr.setMeta(draftKey, meta)));
    return true;
  };
}

function apply(tr: Transaction, draft: CommentDraft | null): CommentDraft | null {
  const given: unknown = tr.getMeta(draftKey);
  const meta = isDraftMeta(given) ? given : undefined;
  if (meta && 'start' in meta) return meta.start;
  if (meta && 'clear' in meta) return null;
  if (!draft || !tr.docChanged) return draft;
  const ranges = draft.ranges
    .map(({ from, to }) => ({ from: tr.mapping.map(from, 1), to: tr.mapping.map(to, -1) }))
    .filter(({ from, to }) => from < to);
  return draftOf(draft.id, ranges);
}

/**
 * The text a comment being started quotes: its ranges' alone, as a column of cells' text; an
 * object selected alone, such as an equation, a picture or a mention, quoted by `quote`, by its
 * label by default (DOCE-COMMENTS-2.47).
 */
export function formatDraftQuote(
  doc: ProseMirrorNode,
  draft: CommentDraft,
  quote: (object: QuotedObject) => string = quoteByLabel,
): string {
  return draft.ranges
    .map(
      (range) => objectsAlone(doc, range, quote) ?? doc.textBetween(range.from, range.to, ' ', ' '),
    )
    .join(' ');
}

/** Keeps the comment being started and draws its anchor, as the stored anchors are drawn. */
export function createCommentDraft(): Plugin<CommentDraft | null> {
  return new Plugin<CommentDraft | null>({
    key: draftKey,
    state: { init: () => null, apply },
    props: {
      decorations(state) {
        const draft = draftKey.getState(state);
        if (!draft) return null;
        return DecorationSet.create(
          state.doc,
          draft.ranges.map(({ from, to }) =>
            Decoration.inline(from, to, {
              nodeName: 'mark',
              'data-comment-id': draft.id,
              'data-comment-draft': 'true',
            }),
          ),
        );
      },
    },
  });
}
