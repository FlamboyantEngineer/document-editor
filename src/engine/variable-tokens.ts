// Typing a `{{key}}` token: once its closing braces are typed, the token becomes a live variable of
// that key, as a template's content reads its tokens. Code keeps its braces as text.

import type { Mark, MarkType, Node as ProseMirrorNode } from 'prosemirror-model';
import { type EditorState, Plugin, PluginKey, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { TYPED_VARIABLE_TOKEN } from '../model/templates/template-content.js';
import { assignElementIds } from './element-ids.js';
import { TYPED_TEXT, type TypedText } from './typed-as-written.js';

/** The variable tokens plugin's key. */
const variableTokensKey = new PluginKey('variable-tokens');

// The longest token text looked back over before the caret.
const LOOK_BACK = 200;

// Inline code and pending insertions or deletions stay literal, including after reopening.
const keepsLiteralText = (type: MarkType) =>
  type.spec.code || type.name === 'insertion' || type.name === 'deletion';

function inLiteralText(
  state: EditorState,
  marks: readonly Mark[],
  [from, to]: readonly [number, number],
) {
  return (
    marks.some((mark) => keepsLiteralText(mark.type)) ||
    Object.values(state.schema.marks).some(
      (type) => keepsLiteralText(type) && state.doc.rangeHasMark(from, to, type),
    )
  );
}

// Replaces the token that the typed text closes with a variable; false when it closes none.
function closeToken(view: EditorView, [from, to]: readonly [number, number], text: string) {
  const { state } = view;
  const variable = state.schema.nodes.template_variable;
  const $from = state.doc.resolve(from);
  const parent = $from.parent;
  if (!variable || view.composing || !text.endsWith('}') || parent.type.spec.code) return false;
  if (parent.type === variable || !parent.canReplaceWith($from.index(), $from.index(), variable)) {
    return false;
  }
  const before = parent.textBetween(
    Math.max(0, $from.parentOffset - LOOK_BACK),
    $from.parentOffset,
    null,
    '￼',
  );
  const match = TYPED_VARIABLE_TOKEN.exec(before + text);
  if (!match?.[1]) return false;
  const prefix = text.slice(0, Math.max(0, text.length - match[0].length));
  const start = Math.min(from, from + text.length - match[0].length);
  const typedMarks = state.storedMarks ?? $from.marks();
  if (inLiteralText(state, typedMarks, [start, from])) return false;
  const $start = state.doc.resolve(start);
  if (!$start.sameParent($from)) return false;
  const marks = start < from ? $start.nodeAfter?.marks : typedMarks;
  const atom = variable.create({ variableKey: match[1] }, null, marks);
  // A single input event can contain prose before the token it closes.
  const content = prefix ? [state.schema.text(prefix, typedMarks), atom] : atom;
  const typed: TypedText = { from, to, text };
  const tr = state.tr.replaceWith(start, to, content);
  view.dispatch(tr.setMeta(TYPED_TEXT, typed));
  return true;
}

/** A plugin that turns each typed `{{key}}` token into a live variable. */
export function createVariableTokens(): Plugin {
  return new Plugin({
    key: variableTokensKey,
    props: {
      handleTextInput: (...[view, from, to, text]) => closeToken(view, [from, to], text),
    },
  });
}

/** Marks the change that turns a document's `{{key}}` text into live variables when it opens. */
export const VARIABLE_TOKENS_REPAIR = 'variableTokensRepair';

// Every `{{key}}` token in a text, with the key as its first group.
const TOKENS = new RegExp(TYPED_VARIABLE_TOKEN.source.replace(/\$$/, ''), 'g');

/**
 * The change that turns each `{{key}}` token a document holds as text into a live variable of
 * that key, where its block may hold one and outside code, as typing it does, out of the undo
 * history; null when the document holds none.
 */
export function repairVariableTokens(state: EditorState): Transaction | null {
  const variable = state.schema.nodes.template_variable;
  if (!variable) return null;
  const tokens: { from: number; to: number; node: ProseMirrorNode }[] = [];
  state.doc.descendants((block, pos) => {
    if (!block.isTextblock) return !block.type.spec.code;
    if (block.type.spec.code) return false;
    block.forEach((child, offset, index) => {
      if (!child.isText || child.marks.some((mark) => keepsLiteralText(mark.type))) return;
      if (!block.canReplaceWith(index, index, variable)) return;
      for (const match of (child.text ?? '').matchAll(TOKENS)) {
        const from = pos + 1 + offset + (match.index ?? 0);
        const node = variable.create({ variableKey: match[1] }, null, child.marks);
        tokens.push({ from, to: from + match[0].length, node });
      }
    });
    return false;
  });
  if (!tokens.length) return null;
  const { tr } = state;
  for (const { from, to, node } of tokens.reverse()) tr.replaceWith(from, to, node);
  // The variables are elements, and the change stays out of the history the element ids follow.
  assignElementIds(tr, {});
  return tr.setMeta('addToHistory', false).setMeta(VARIABLE_TOKENS_REPAIR, true);
}

/** The document editing entry of the variable tokens. */
export const VARIABLE_TOKENS_PLUGIN = {
  name: 'variable-tokens',
  priority: 840,
  build: () => [createVariableTokens()],
};
