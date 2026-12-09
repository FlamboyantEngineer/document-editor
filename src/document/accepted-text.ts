// The text a document shows with every suggestion accepted, including cited notes.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { idOf } from '../engine/footnote-model.js';
import { shownText } from '../engine/search-text.js';
import { breakOf } from '../engine/suggested-breaks.js';
import { type DocumentValues, storedValues } from '../model/document-values.js';
import { isCaptionNode } from '../model/schema/caption-content.js';
import { isString } from '../utils/value-guards.js';

// The character search reads an inline object that shows no text as.
const OBJECT = '\uFFFC';

// An inline node's text as search reads it (`shownText`), a line break as one, and an object
// that shows no text as nothing.
function inlineText(node: ProseMirrorNode, values: DocumentValues): string {
  if (node.type.name === 'hard_break') return '\n';
  const text = shownText(node, values);
  return !node.isText && text === OBJECT ? '' : text;
}

// The code a linked code block holds, a line per line.
function linkedCodeText(node: ProseMirrorNode): string[] {
  const { code } = node.attrs;
  if (node.type.name !== 'linked_code_block' || !isString(code)) return [];
  return code.split('\n').filter((line) => line.trim());
}

// Whether a caption is hidden: its figure, or the table or code block its holder holds, shows none.
function isHiddenCaption(node: ProseMirrorNode, parent: ProseMirrorNode | null): boolean {
  if (!parent || !isCaptionNode(node)) return false;
  const object = parent.type.name === 'figure' ? parent : parent.lastChild;
  return object?.attrs.captionEnabled === false;
}

function isDeleted(node: ProseMirrorNode): boolean {
  return (
    node.attrs.suggestionSplitKind === 'deletion' ||
    node.type.schema.marks.deletion?.isInSet(node.marks) !== undefined
  );
}

// Notes live apart from their markers. They remain visible if any marker survives acceptance.
function acceptedFootnotes(doc: ProseMirrorNode): ReadonlySet<string> {
  const ids = new Set<string>();
  doc.descendants((node, _pos, parent) => {
    if (isDeleted(node) || isHiddenCaption(node, parent) || node.type.name === 'page_footnotes')
      return false;
    if (node.type.name === 'footnote_reference') {
      const id = idOf(node);
      if (id !== null) ids.add(id);
    }
    return true;
  });
  return ids;
}

/** The content and cited note bodies a reader sees with suggestions accepted. */
export function acceptedDocumentText(doc: ProseMirrorNode): string {
  const notes = acceptedFootnotes(doc);
  const values = storedValues(doc);
  const lines: string[] = [];
  const readChildren = (parent: ProseMirrorNode) => {
    // A removed break can only join the immediately preceding surviving sibling text block.
    let precedingLine = -1;
    parent.forEach((node) => {
      if (isDeleted(node) || isHiddenCaption(node, parent)) return;
      if (node.type.name === 'footnote_entry' && !notes.has(idOf(node) ?? '')) return;
      if (!node.isTextblock) {
        precedingLine = -1;
        for (const line of linkedCodeText(node)) lines.push(line);
        readChildren(node);
        return;
      }
      let line = '';
      node.forEach((child) => {
        if (!isDeleted(child)) line += inlineText(child, values);
      });
      if (precedingLine >= 0 && breakOf(node)?.change === 'delete') lines[precedingLine] += line;
      else {
        precedingLine = lines.length;
        lines.push(line);
      }
    });
  };
  readChildren(doc);
  return lines.filter((line) => line.trim()).join('\n');
}
