// Text that opens a menu as the writer types it: a trigger character at the start of a text block
// or after a space, then the query typed after it, up to the caret, such as `/head` or `@ada`.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { Command, EditorState } from 'prosemirror-state';

/** A character that opens a menu where the writer types it. */
export interface TextTrigger {
  /** The character, such as `/` or `@`. */
  readonly char: string;
  /** The query may hold single spaces between words, as a person's name does. Defaults to false. */
  readonly allowSpaces?: boolean | undefined;
}

/** A trigger typed before the caret: its range, from the character to the caret, and the query. */
export interface TriggerMatch {
  readonly char: string;
  readonly from: number;
  readonly to: number;
  readonly query: string;
}

// The longest query a trigger reads; past it, the writer is typing text, not a query.
const MAX_QUERY = 40;

// A trailing space can begin the next name. Inline objects and breaks stop a query.
const validQuery = (text: string, allowSpaces = false) =>
  allowSpaces ? /^(?:[^\s\uFFFC]+(?: [^\s\uFFFC]+)* ?)?$/u.test(text) : !/[\s\uFFFC]/u.test(text);

/**
 * The trigger typed before the caret, while the selection is a caret in a text block that is not
 * code, the trigger starts the block or follows a space, and its query is at most 40 characters;
 * null otherwise.
 */
export function findTriggerAt(state: EditorState, trigger: TextTrigger): TriggerMatch | null {
  const { selection } = state;
  if (!selection.empty) return null;
  const { $from } = selection;
  const parent: ProseMirrorNode = $from.parent;
  if (!parent.inlineContent || parent.type.spec.code) return null;
  const { char, allowSpaces } = trigger;
  // Include the space before a maximum-length query even in a long paragraph.
  const start = Math.max(0, $from.parentOffset - MAX_QUERY - char.length - 1);
  const before = parent.textBetween(start, $from.parentOffset, undefined, '\uFFFC');
  const at = before.lastIndexOf(char);
  if (!char || at < 0 || (at === 0 ? start > 0 : !/\s/u.test(before.charAt(at - 1)))) return null;
  const query = before.slice(at + char.length);
  if (query.length > MAX_QUERY || !validQuery(query, allowSpaces)) return null;
  const from = $from.pos - query.length - char.length;
  const code = state.schema.marks.code;
  if (code && state.doc.rangeHasMark(from, $from.pos, code)) return null;
  return { char, from, to: $from.pos, query };
}

/** Takes a trigger's text out of the document, and puts a node in its place when given one. */
export function replaceTrigger(match: TriggerMatch, node?: ProseMirrorNode): Command {
  return (state, dispatch) => {
    if (match.from < 0 || match.to > state.doc.content.size) return false;
    if (state.doc.textBetween(match.from, match.to) !== `${match.char}${match.query}`) return false;
    if (dispatch) {
      const tr = node
        ? state.tr.replaceWith(match.from, match.to, node)
        : state.tr.delete(match.from, match.to);
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}
