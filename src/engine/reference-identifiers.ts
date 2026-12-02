// The parts of a citation that identify what it cites, its document's number, its revision and its
// target's number, each kept as one unbreakable part (`data-reference-identifier`), so a line
// breaks in a citation's title but never inside `PWR-100`, `Rev B` or `Table 2.1`.

import type { MarkType, Node as ProseMirrorNode } from 'prosemirror-model';
import { Plugin, PluginKey, type Transaction } from 'prosemirror-state';
import { ReplaceStep, type Step } from 'prosemirror-transform';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { citationIdentifiers } from '../model/citation-identifiers.js';
import { isInlineTextOnly } from './transaction-kind.js';

const identifiersKey = new PluginKey<DecorationSet>('reference-identifiers');

/** The marks that keep each citation's identifiers whole, for a document. */
export function referenceIdentifiers(doc: ProseMirrorNode): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    for (const [from, to] of citationIdentifiers(node, pos + 1))
      decorations.push(Decoration.inline(from, to, { 'data-reference-identifier': '' }));
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

// Whether a text block holds text with a mark of a type.
function holdsMark(block: ProseMirrorNode, type: MarkType): boolean {
  let found = false;
  block.forEach((child) => {
    if (type.isInSet(child.marks)) found = true;
  });
  return found;
}

// Whether a text step types or deletes in a block holding no citation, adding none.
function missesCitations(step: Step, doc: ProseMirrorNode | undefined, type: MarkType): boolean {
  if (!doc || !(step instanceof ReplaceStep)) return false;
  if (holdsMark(doc.resolve(step.from).parent, type)) return false;
  let plain = true;
  step.slice.content.forEach((node) => {
    if (type.isInSet(node.marks)) plain = false;
  });
  return plain;
}

/**
 * Whether a change may move or change a citation's identifiers: any but one that only types or
 * deletes text (`isInlineTextOnly`) in blocks that hold no citation, adding none, which leaves
 * every identifier where its marks map to.
 */
function touchesCitations(tr: Transaction): boolean {
  const type = tr.doc.type.schema.marks.reference;
  if (!type || !tr.docChanged) return false;
  if (!isInlineTextOnly(tr)) return true;
  return !tr.steps.every((step, index) => missesCitations(step, tr.docs[index], type));
}

/**
 * Marks the identifiers of the document's citations, which a line could break inside at a space or
 * a hyphen, as one unbreakable part each (`data-reference-identifier`), for a stylesheet to keep
 * whole (DOCE-REFERENCES-1.13).
 */
export function createReferenceIdentifiers(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: identifiersKey,
    state: {
      init: (_config, state) => referenceIdentifiers(state.doc),
      apply: (tr, value) =>
        touchesCitations(tr) ? referenceIdentifiers(tr.doc) : value.map(tr.mapping, tr.doc),
    },
    props: { decorations: (state) => identifiersKey.getState(state) ?? null },
  });
}
