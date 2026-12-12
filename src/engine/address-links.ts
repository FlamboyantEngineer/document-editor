// Addresses becoming links as they are written (DOCE-EDITING-6.7): a web address typed and followed
// by a space becomes a link to itself, which Backspace right after takes back as the other typing
// shortcuts; one followed by Enter becomes one too; and a web or mail address pasted over selected
// text links that text rather than replacing it.

import { InputRule } from 'prosemirror-inputrules';
import type { MarkType, Schema } from 'prosemirror-model';
import { type EditorState, Plugin, PluginKey, TextSelection } from 'prosemirror-state';
import { safeHref } from '../model/schema/dom-attributes.js';
import { setLink } from './object-commands.js';

// A web address at the end of the text, after its start, a space or an opening bracket or quote.
const TYPED_ADDRESS = /(?<=^|[\s([{<"'“‘])(?:https?:\/\/|www\.)[^\s<>]+$/iu;

// A shortcut inside an address would change where it points before the writer finishes typing.
// Intercept only punctuation that can complete a mark or a typography rule. Leave the space
// after the address to the link rule, and ordinary characters to the browser.
export const literalAddress = new InputRule(
  /(?<=^|[\s([{<"'“‘])(?:https?:\/\/|www\.)[^\s<>]*[-._*~\u0060)"'=]$/iu,
  (state, match, ...[start, end, typed]: [number, number, string]) =>
    typed ? state.tr.insertText(typed, start + match[0].length - typed.length, end) : state.tr,
  { undoable: false, inCodeMark: false },
);

const brackets = new Map([
  [')', '('],
  [']', '['],
  ['}', '{'],
]);

// Punctuation that ends a sentence around an address rather than belonging to it.
const TRAILING = /[.,;:!?'"”’]+$/u;

/** A web address that ends a text: what it links to, and how far before the text's end it starts and ends. */
interface EndingAddress {
  readonly href: string;
  /** From the text's end back to the address's start. */
  readonly start: number;
  /** From the text's end back to the address's end: the punctuation after it. */
  readonly end: number;
}

// The web address a text ends with, past the punctuation that ends a sentence; null when it ends
// with none.
function endingAddress(text: string): EndingAddress | null {
  const typed = TYPED_ADDRESS.exec(text)?.[0];
  if (!typed) return null;
  let address = typed.replace(TRAILING, '');
  // A closing bracket the address does not open belongs to the sentence.
  while (address.length) {
    const close = address.slice(-1);
    const open = brackets.get(close);
    if (!open || count(address, open) >= count(address, close)) break;
    address = address.slice(0, -1).replace(TRAILING, '');
  }
  const href = /^www\./iu.test(address) ? `https://${address}` : address;
  if (!isWholeAddress(href)) return null;
  return { href, start: typed.length, end: typed.length - address.length };
}

const count = (text: string, character: string) => text.split(character).length - 1;

// Whether an address names a web host, mail box or telephone the document may link to.
function isWholeAddress(href: string): boolean {
  if (safeHref(href) === null) return false;
  try {
    const url = new URL(href);
    if (url.protocol === 'mailto:' || url.protocol === 'tel:') return url.pathname.length > 0;
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname.includes('.');
  } catch {
    return false;
  }
}

/** A range of the document. */
interface Range {
  readonly from: number;
  readonly to: number;
}

// Whether a range may take a link: in a block that allows it, outside code, not linked already.
function takesLink(state: EditorState, { from, to }: Range, type: MarkType): boolean {
  const $from = state.doc.resolve(from);
  return (
    $from.parent.type.allowsMarkType(type) &&
    !$from.parent.type.spec.code &&
    !state.doc.rangeHasMark(from, to, type) &&
    !state.doc.rangeHasMark(from, to, state.schema.marks.code ?? type)
  );
}

/**
 * A web address typed and followed by a space becomes a link to itself; Backspace right after takes
 * it back (`undoTypingRule`).
 */
export function addressRules(schema: Schema): InputRule[] {
  const type = schema.marks.link;
  if (!type) return [];
  const rule = new InputRule(
    /(?<=^|[\s([{<"'“‘])(?:https?:\/\/|www\.)[^\s<>]+\s$/iu,
    (state, match, ...[start, end, typed]: [number, number, string]) => {
      const written = match[0].slice(0, match[0].length - typed.length);
      const found = endingAddress(written);
      if (!found) return null;
      const from = start;
      const to = start + written.length - found.end;
      if (!takesLink(state, { from, to }, type)) return null;
      return state.tr
        .insertText(typed, start + written.length, end)
        .addMark(from, to, type.create({ href: found.href }))
        .removeStoredMark(type);
    },
    { inCodeMark: false },
  );
  return [rule];
}

/**
 * The plugin that links an address the writer ends with Enter, and links selected text to an
 * address pasted over it.
 */
export function createAddressLinks(): Plugin {
  // The document and caret an Enter was pressed on, until the change it made.
  let enter: { doc: EditorState['doc']; head: number } | null = null;
  return new Plugin({
    key: new PluginKey('address-links'),
    props: {
      handleKeyDown(view, event) {
        const plain = !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey;
        const { selection, doc } = view.state;
        enter =
          event.key === 'Enter' && plain && selection.empty ? { doc, head: selection.head } : null;
        return false;
      },
      handlePaste(view, event, slice) {
        const text = event.clipboardData?.getData('text/plain').trim() ?? '';
        const href = pastedAddress(text);
        const { state } = view;
        const { selection } = state;
        const type = state.schema.marks.link;
        if (!href || !type || slice.content.childCount > 1) return false;
        if (!(selection instanceof TextSelection) || selection.empty) return false;
        if (!selection.$from.sameParent(selection.$to)) return false;
        if (!takesLink(state, selection, type)) return false;
        return setLink(href)(state, (tr) => view.dispatch(tr.setMeta('uiEvent', 'paste')));
      },
    },
    appendTransaction(transactions, _before, after) {
      const pressed = enter;
      enter = null;
      const first = transactions[0];
      const type = after.schema.marks.link;
      if (!pressed || !type || !first?.docChanged || first.before !== pressed.doc) return null;
      // The block the Enter left, which ends where the caret was.
      const end = first.mapping.map(pressed.head, -1);
      const $end = after.doc.resolve(end);
      if (!$end.parent.isTextblock || end !== $end.end()) return null;
      const text = $end.parent.textBetween(
        Math.max(0, $end.parentOffset - 2048),
        $end.parentOffset,
        undefined,
        '\ufffc',
      );
      const found = endingAddress(text);
      if (!found) return null;
      const from = end - found.start;
      const to = end - found.end;
      if (!takesLink(after, { from, to }, type)) return null;
      return after.tr.addMark(from, to, type.create({ href: found.href }));
    },
  });
}

// The address a pasted text is: a whole web, mail or telephone address, or a bare web one.
function pastedAddress(text: string): string | null {
  if (!text || /\s/u.test(text)) return null;
  const href = /^www\./iu.test(text) ? `https://${text}` : text;
  return /^(?:https?|mailto|tel):/iu.test(href) && isWholeAddress(href) ? href : null;
}
