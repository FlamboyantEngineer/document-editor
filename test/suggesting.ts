// Suggest mode in the engine's tests: a document of paragraphs, commands run as one writer's
// suggestions, and what the blocks and their suggestions read.

import type { Node } from 'prosemirror-model';
import { type Command, EditorState, type Plugin, TextSelection } from 'prosemirror-state';
import {
  createSuggestionRefusal,
  markSuggestionRefused,
} from '../src/engine/suggestion-refusal.js';
import { suggestTransaction } from '../src/engine/suggestions.js';
import { readDocumentFile, type StoredNode } from '../src/model/index.js';
import { isFields } from '../src/utils/value-guards.js';
import { documentSchema } from './document-markup.js';

export const paragraph = (value: string): StoredNode => ({
  type: 'paragraph',
  content: value ? [{ type: 'text', text: value }] : [],
});

/** An editor state of stored content, which keeps why suggest mode refused a change. */
export function suggestingState(content: StoredNode[], plugins: Plugin[] = []): EditorState {
  const doc = readDocumentFile(
    { formatVersion: 1, sections: [{ name: null, content }] },
    documentSchema,
  ).doc;
  return EditorState.create({ doc, plugins: [createSuggestionRefusal(), ...plugins] });
}

/** Where a text occurs in a document, the first time or the `nth` from 0, or -1. */
export function positionOf(doc: Node, value: string, nth = 0): number {
  let found = -1;
  let seen = 0;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(value)) {
      if (seen === nth) found = pos + node.text.indexOf(value);
      seen += 1;
    }
    return found < 0;
  });
  return found;
}

export function select(state: EditorState, from: number, to = from): EditorState {
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
}

let ids = 0;

/** A fresh eight-digit suggestion id. */
export const nextId = () => (ids += 1).toString(16).padStart(8, '0');

/**
 * Runs a command in suggest mode by `author`: the state after it, or, when suggest mode refuses
 * the change, the state with the refusal recorded in its place.
 */
export function suggest(state: EditorState, command: Command, author: string): EditorState {
  let next = state;
  command(state, (tr) => {
    const rewritten = suggestTransaction(tr, state, { author, newId: nextId });
    next = state.apply(rewritten ?? markSuggestionRefused(state, tr));
  });
  return next;
}

/** Runs a command as it is, such as a decision; the state after it. */
export function run(state: EditorState, command: Command): EditorState {
  let next = state;
  command(state, (tr) => (next = state.apply(tr)));
  return next;
}

export const typing =
  (text: string): Command =>
  (state, dispatch) => {
    dispatch?.(state.tr.insertText(text));
    return true;
  };

/** Each text block's suggested kind, or `-` for none, and its text. */
// How a block's line starts: ¶+ or ¶- after a suggested paragraph break added or taken away, the
// kind of a block suggested whole, or '-'.
function blockLead(node: Node): string {
  const pending: unknown = node.attrs.suggestionBreak;
  if (isFields(pending)) return pending.change === 'insert' ? '¶+' : '¶-';
  return String(node.attrs.suggestionSplitKind ?? '-');
}

export function blocksOf(doc: Node): string[] {
  const blocks: string[] = [];
  doc.descendants((node) => {
    if (node.isTextblock) blocks.push(`${blockLead(node)}:${node.textContent}`);
    return !node.isTextblock;
  });
  return blocks;
}
