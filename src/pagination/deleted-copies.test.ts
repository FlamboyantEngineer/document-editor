import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { Transform } from 'prosemirror-transform';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { createVersionChanges } from '../engine/version-changes.js';
import { isDeletedCopy, readDocumentFile, type StoredNode } from '../model/index.js';
import { dropDeletedCopies } from '../model/pagination/deleted-copies.js';
import { decorationAttrs } from './decoration-parts.js';
import { deletedCopyDecorations, withDeletedCopies } from './deleted-copies.js';

const text = (value: string): StoredNode => ({ type: 'text', text: value });
const paragraph = (id: string, ...content: StoredNode[]): StoredNode => ({
  type: 'paragraph',
  attrs: { id },
  content,
});
const item = (id: string, value: string): StoredNode => ({
  type: 'listItem',
  attrs: { id: `i${id}` },
  content: [paragraph(`q${id}`, text(value))],
});
const list = (...items: StoredNode[]): StoredNode => ({
  type: 'bulletList',
  attrs: { id: 'l0000001' },
  content: items,
});
const read = (...content: StoredNode[]) =>
  readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema).doc;
const kept = paragraph('a0000009', text('Kept after'));

// The newer version compared with the older one, as the editor's state.
const comparing = (older: ProseMirrorNode, newer: ProseMirrorNode) =>
  EditorState.create({ doc: newer, plugins: [createVersionChanges({ previous: () => older })] });

// Each copy a document holds: its type and text.
function copiesIn(doc: ProseMirrorNode): string[] {
  const found: string[] = [];
  doc.descendants((node) => {
    if (isDeletedCopy(node)) found.push(`${node.type.name}: ${node.textContent}`);
    return !isDeletedCopy(node);
  });
  return found;
}

describe('deleted blocks laid out on the pages', () => {
  it('DOCE-VERSIONS-2.7 lays each deleted block out as a copy of its own kind where it shows', () => {
    const older = read(list(item('1', 'One'), item('2', 'Two'), item('3', 'Three')), kept);
    const newer = read(list(item('1', 'One'), item('3', 'Three')), kept);
    const state = comparing(older, newer);
    const shown = withDeletedCopies(state);
    expect(copiesIn(shown)).toEqual(['list_item: Two']);
    // In its list, between the items kept.
    const items: string[] = [];
    shown.descendants((node) => {
      if (node.type.name === 'list_item') items.push(node.textContent);
      return node.type.name !== 'list_item';
    });
    expect(items).toEqual(['One', 'Two', 'Three']);
    // The state's document is left as it is, and the same drawing gives the same document.
    expect(copiesIn(state.doc)).toEqual([]);
    expect(withDeletedCopies(state)).toBe(shown);
  });

  it('DOCE-VERSIONS-2.7 lays out the state’s document when nothing deleted shows', () => {
    const doc = read(kept);
    expect(withDeletedCopies(comparing(doc, doc))).toBe(doc);
    expect(withDeletedCopies(EditorState.create({ doc }))).toBe(doc);
  });

  it('DOCE-VERSIONS-2.7 leaves a deleted block’s footnote markers out of its copy', () => {
    const note: StoredNode = { type: 'footnote', attrs: { id: 'n0000001' }, content: [text('A')] };
    const older = read(paragraph('a0000001', text('Noted'), note, text(' text')), kept);
    const shown = withDeletedCopies(comparing(older, read(kept)));
    expect(copiesIn(shown)).toEqual(['paragraph: Noted text']);
    const markers: string[] = [];
    shown.descendants((node) => {
      if (node.type.name === 'footnote_reference') markers.push(node.type.name);
    });
    expect(markers).toEqual([]);
  });

  it('DOCE-VERSIONS-2.7 drops the copies where the pages are joined, and marks them for their bars', () => {
    const older = read(paragraph('a0000001', text('Gone')), kept);
    const state = comparing(older, read(kept));
    const shown = withDeletedCopies(state);
    const tr = new Transform(shown);
    dropDeletedCopies(tr);
    expect(tr.doc.eq(state.doc)).toBe(true);
    const attrs = deletedCopyDecorations(shown)
      .find()
      .map((decoration) => decorationAttrs(decoration));
    expect(attrs).toEqual([
      { 'data-diff-deleted-block': 'true', contenteditable: 'false' },
      { 'data-diff-change': 'deletion' },
    ]);
  });

  it('DOCE-VERSIONS-2.7 tells a deleted code block with its caption as one copy, and drops it whole', () => {
    const code = (id: string, value: string): StoredNode => ({
      type: 'codeBlock',
      attrs: { id },
      content: [text(value)],
    });
    const after = paragraph('a0000002', text('After'));
    const captioned: StoredNode = {
      type: 'codeBlock',
      attrs: { id: 'c0000002' },
      content: [{ type: 'caption', content: [text('The old call')] }, text('deleted();')],
    };
    const older = read(code('c0000001', 'kept();'), captioned, after);
    const state = comparing(older, read(code('c0000001', 'kept();'), after));
    const shown = withDeletedCopies(state);
    expect(copiesIn(shown)).toEqual(['code_figure: The old calldeleted();']);
    const tr = new Transform(shown);
    dropDeletedCopies(tr);
    expect(tr.doc.eq(state.doc)).toBe(true);
    // Struck whole, with one bar beside its caption and its code.
    const marked = deletedCopyDecorations(shown)
      .find()
      .map((decoration) => {
        const attrs = decorationAttrs(decoration);
        return `${String(shown.nodeAt(decoration.from)?.type.name)} ${JSON.stringify(attrs)}`;
      });
    expect(marked).toEqual([
      'code_figure {"data-diff-deleted-block":"true","contenteditable":"false","data-diff-change":"deletion"}',
    ]);
  });

  it('DOCE-VERSIONS-2.7 shows a deleted code block with an empty caption without its caption', () => {
    const code = (id: string, value: string): StoredNode => ({
      type: 'codeBlock',
      attrs: { id },
      content: [text(value)],
    });
    const after = paragraph('a0000002', text('After'));
    const older = read(code('c0000001', 'kept();'), code('c0000002', 'deleted();'), after);
    const state = comparing(older, read(code('c0000001', 'kept();'), after));
    const shown = withDeletedCopies(state);
    expect(copiesIn(shown)).toEqual(['code_figure: deleted();']);
    const copies: ProseMirrorNode[] = [];
    shown.descendants((node) => {
      if (node.type.name === 'code_block' && node.textContent === 'deleted();') copies.push(node);
    });
    expect(copies.map((copy) => copy.attrs)).toMatchObject([{ captionEnabled: false }]);
    const tr = new Transform(shown);
    dropDeletedCopies(tr);
    expect(tr.doc.eq(state.doc)).toBe(true);
  });
});
