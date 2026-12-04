// Deleted text drawn in place in a version comparison, word by word, with the objects it deleted:
// a footnote's marker with the number it had, another object as the document drew it.

import { DOMSerializer, type Node as ProseMirrorNode } from 'prosemirror-model';
import { Decoration } from 'prosemirror-view';
import type { Writable } from '../utils/writable.js';
import type { DeletedObject } from './version-objects.js';

// What a deleted word's widget carries: the view's widget options and the word.
type WidgetSpec = Writable<NonNullable<Parameters<typeof Decoration.widget>[2]>>;

/** What marks a decoration as a block's own change, in its spec. */
export const OWN = { ownChange: true };

// A deleted run of text, or a deleted block's text (`data-diff-block`).
function deletedText(owner: Document, text: string, block = false): HTMLElement {
  const element = owner.createElement('del');
  element.setAttribute('data-diff-change', 'deletion');
  if (block) element.setAttribute('data-diff-block', 'true');
  element.textContent = text;
  return element;
}

// The words of a text and the white space after each, the first with any space before it; each
// object character (`￼`) a word of its own, so the object it stands for is drawn alone.
function wordsOf(text: string): string[] {
  const words = text.match(/\s*(?:￼|[^\s￼]+)\s*/gu) ?? [];
  return words.length ? words : text ? [text] : [];
}

/** Where deleted text is drawn, and how. */
interface DeletedWords {
  readonly pos: number;
  /** The texts deleted there, each a deleted block's on lines of its own when `alone`. */
  readonly texts: readonly string[];
  /** The widgets' key, which each word's extends. */
  readonly key: string;
  /** Deleted blocks' text: on lines of their own before the block's content, or after it. */
  readonly alone?: 'before' | 'after' | undefined;
  readonly own?: boolean | undefined;
  /** Sets the deleted words' other attributes. */
  readonly mark?: ((element: HTMLElement) => void) | undefined;
  /** Each object the texts delete, in order, drawn as its object character's word. */
  readonly objects?: readonly DeletedObject[] | undefined;
}

// The object each drawn word stands for, if it is an object character's.
function wordObjects(drawn: readonly DrawnWord[], objects: readonly DeletedObject[] = []) {
  let next = 0;
  return drawn.map((each) => {
    if (each.word === null || !each.word.includes('￼')) return null;
    next += 1;
    return objects[next - 1] ?? null;
  });
}

// A short name for each deleted object drawn, for its widget's key.
const objectKeys = new WeakMap<ProseMirrorNode, string>();
let objectsKeyed = 0;
function objectKey(object: DeletedObject | null): string {
  if (!object) return '';
  if (object.note !== null) return `|${String(object.number)}|${object.note}`;
  if (!object.node) return '';
  let key = objectKeys.get(object.node);
  if (!key) {
    objectsKeyed += 1;
    key = `|object-${String(objectsKeyed)}`;
    objectKeys.set(object.node, key);
  }
  return key;
}

// A deleted object's word: a footnote's marker names its text (`data-diff-footnote`) and the
// number it had (`data-diff-footnote-number`); another object is drawn as the document drew it.
function drawObject(element: HTMLElement, object: DeletedObject) {
  if (object.note !== null) {
    element.title = object.note;
    element.setAttribute('data-diff-footnote', 'true');
    if (object.number !== null)
      element.setAttribute('data-diff-footnote-number', String(object.number));
    return;
  }
  if (!object.node) return;
  const drawn = DOMSerializer.fromSchema(object.node.type.schema).serializeNode(object.node, {
    document: element.ownerDocument,
  });
  element.setAttribute('data-diff-object', 'deletion');
  element.replaceChildren(drawn);
}

/** One element drawn among deleted words: a word, or a break before or after a deleted block. */
type DrawnWord = { readonly word: string; readonly group: string } | { readonly word: null };

// The elements drawn for deleted texts, in order: the words of each, a deleted block's text with a
// break after it before the content, or before it after the content.
function drawnWords({ texts, key, alone }: DeletedWords): DrawnWord[] {
  const drawn: DrawnWord[] = [];
  texts.forEach((text, index) => {
    if (alone === 'after') drawn.push({ word: null });
    const group = `${key}-${String(index)}`;
    for (const word of wordsOf(text)) drawn.push({ word, group });
    if (alone === 'before') drawn.push({ word: null });
  });
  return drawn;
}

/**
 * Deleted text drawn in place, word by word: each word, with the white space after it, a widget of
 * its own whose spec names the word (`insertedText`) and the text it is part of (`insertedGroup`),
 * so the pages' text layout lays the words out on the block's lines and a line can break between
 * two of them (DOCE-PAGINATION-11.11). The words of a text deleted inside a block come before what
 * follows them; deleted blocks' texts are on lines of their own, each with a break after it, or
 * before it, drawn by a widget of its own. The widgets' sides go up by 2 in drawing order, before
 * the content up to -2 and after it from 1, so a break can be drawn between any two.
 */
export function deletedWords(words: DeletedWords): Decoration[] {
  const { pos, key, alone } = words;
  const drawn = drawnWords(words);
  const objects = wordObjects(drawn, words.objects);
  const sideOf = (index: number) =>
    alone === 'after' ? 1 + 2 * index : -2 * (drawn.length - index);
  return drawn.map((each, index) => {
    const side = sideOf(index);
    if (each.word === null) {
      return Decoration.widget(
        pos,
        (view) => {
          const element = view.dom.ownerDocument.createElement('span');
          element.setAttribute('data-diff-block-break', 'true');
          return element;
        },
        { side, key: `${key}-break-${String(index)}` },
      );
    }
    const { word, group } = each;
    const object = objects[index] ?? null;
    const spec: WidgetSpec = {
      insertedText: word,
      insertedGroup: group,
      side,
      key: `${index === 0 ? key : `${key}#${String(index)}`}${objectKey(object)}`,
    };
    if (words.own) Object.assign(spec, OWN);
    if (alone) spec.alone = alone;
    return Decoration.widget(
      pos,
      (view) => {
        const element = deletedText(view.dom.ownerDocument, word, Boolean(alone));
        words.mark?.(element);
        if (object) drawObject(element, object);
        return element;
      },
      spec,
    );
  });
}
