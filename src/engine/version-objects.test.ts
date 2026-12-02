import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { compareVersions } from './version-compare.js';
import { versionChangeDecorations } from './version-decorations.js';

const text = (value: string): StoredNode => ({ type: 'text', text: value });
const paragraph = (id: string, ...content: StoredNode[]): StoredNode => ({
  type: 'paragraph',
  attrs: { id },
  content,
});
const math = (source: string): StoredNode => ({ type: 'math', attrs: { source } });
const mention = (person: string, label: string): StoredNode => ({
  type: 'mention',
  attrs: { person, label },
});
const read = (...content: StoredNode[]) =>
  readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema).doc;

// Each decoration's attributes, with the name of the node it starts on, deleted words left out.
function drawn(older: ProseMirrorNode, newer: ProseMirrorNode, display: 'markup' | 'bars') {
  const changes = compareVersions(older, newer);
  return versionChangeDecorations(newer, changes, display)
    .find()
    .filter((decoration) => (decoration.spec as Struck).insertedText === undefined)
    .map((decoration) => {
      const { attrs } = (decoration as unknown as { type: { attrs?: object } }).type;
      const node = newer.nodeAt(decoration.from);
      return `${node?.isText ? 'text' : String(node?.type.name)} ${JSON.stringify(attrs ?? null)}`;
    });
}

interface Struck {
  readonly insertedText?: string;
}

// The deleted words drawn in markup, each as its element's deletion, object and text.
function struck(older: ProseMirrorNode, newer: ProseMirrorNode) {
  const changes = compareVersions(older, newer);
  return versionChangeDecorations(newer, changes, 'markup')
    .find()
    .filter((decoration) => (decoration.spec as Struck).insertedText !== undefined)
    .map((decoration) => {
      const { toDOM } = (decoration as unknown as { type: { toDOM: (view: unknown) => Element } })
        .type;
      const element = toDOM({ dom: { ownerDocument: document } });
      const object = element.getAttribute('data-diff-object') ?? '-';
      return `${element.tagName.toLowerCase()} ${object} ${String(element.textContent)}`;
    });
}

describe('objects in a comparison', () => {
  it('DOCE-VERSIONS-2.1 marks an equation whose text changed whole, never its words', () => {
    const older = read(paragraph('a0000001', text('Only '), math('x^2'), text(' changes.')));
    const newer = read(paragraph('a0000001', text('Only '), math('x^3'), text(' changes.')));
    expect(drawn(older, newer, 'markup')).toEqual([
      'paragraph {"data-diff-change":"modification","data-diff-lines":"kept"}',
      'math_inline {"data-diff-line":"modification","data-diff-change":"modification","data-diff-object":"modification"}',
    ]);
    // As bars, the equation's line takes a bar and the equation itself is not outlined.
    expect(drawn(older, newer, 'bars')).toEqual([
      'paragraph {"data-diff-change":"modification","data-diff-lines":"kept"}',
      'math_inline {"data-diff-line":"modification"}',
    ]);
    // The older equation's text is struck before it, as a replaced word's is.
    expect(struck(older, newer)).toEqual(['del - x^2']);
  });

  it('DOCE-VERSIONS-2.1 marks a kept object whose attributes changed as a replaced word', () => {
    const older = read(paragraph('a0000001', text('By '), mention('grace', 'Grace'), text('.')));
    const newer = read(paragraph('a0000001', text('By '), mention('ada', 'Ada'), text('.')));
    expect(drawn(older, newer, 'markup')).toEqual([
      'paragraph {"data-diff-change":"modification","data-diff-lines":"kept"}',
      'mention {"data-diff-line":"modification","data-diff-change":"modification","data-diff-object":"modification"}',
    ]);
    // The older object is drawn struck before it.
    expect(struck(older, newer)).toEqual(['del deletion @Grace']);
  });

  it('DOCE-VERSIONS-2.1 marks a display equation whole, with no lines', () => {
    const block = (source: string): StoredNode => ({
      type: 'mathBlock',
      attrs: { id: 'm0000001', source },
    });
    expect(drawn(read(block('a^2')), read(block('a^3')), 'markup')).toEqual([
      'math_display {"data-diff-change":"modification","data-diff-object":"modification"}',
    ]);
    // As bars, it takes its bar alone.
    expect(drawn(read(block('a^2')), read(block('a^3')), 'bars')).toEqual([
      'math_display {"data-diff-change":"modification"}',
    ]);
  });

  it('DOCE-VERSIONS-2.1 marks a figure whose picture changed on the figure, a caption edit in its words', () => {
    const figure = (src: string, caption: string): StoredNode => ({
      type: 'figure',
      attrs: { id: 'f0000001', src, alt: 'Drawing', width: 30, height: 9 },
      content: [{ type: 'caption', content: [text(caption)] }],
    });
    const pictured = drawn(
      read(figure('a.png', 'Valve')),
      read(figure('b.png', 'Valve')),
      'markup',
    );
    expect(pictured).toContain(
      'figure {"data-diff-change":"modification","data-diff-object":"modification"}',
    );
    const barred = drawn(read(figure('a.png', 'Valve')), read(figure('b.png', 'Valve')), 'bars');
    expect(barred).toContain('figure {"data-diff-change":"modification"}');
    const captioned = drawn(
      read(figure('a.png', 'The valve in its seat')),
      read(figure('a.png', 'The valve seated in its seat')),
      'markup',
    );
    expect(captioned.filter((each) => each.startsWith('figure '))).toEqual([]);
  });

  it('DOCE-VERSIONS-2.1 draws a deleted footnote marker with the number it had', () => {
    const note = (id: string, value: string): StoredNode => ({
      type: 'footnote',
      attrs: { id },
      content: [text(value)],
    });
    const older = read(
      paragraph(
        'a0000001',
        text('One'),
        note('n0000001', 'First.'),
        text(' two'),
        note('n0000002', 'Second.'),
      ),
    );
    const newer = read(
      paragraph('a0000001', text('One'), note('n0000001', 'First.'), text(' two')),
    );
    const changes = compareVersions(older, newer);
    const widget = versionChangeDecorations(newer, changes, 'markup')
      .find()
      .find((decoration) => (decoration.spec as { insertedText?: string }).insertedText === '￼');
    expect((widget?.spec as { key?: string }).key).toMatch(/\|2\|Second\.$/);
    const element = (
      widget as unknown as { type: { toDOM: (view: unknown) => HTMLElement } }
    ).type.toDOM({
      dom: { ownerDocument: document },
    });
    expect([element.title, element.getAttribute('data-diff-footnote-number')]).toEqual([
      'Second.',
      '2',
    ]);
  });
});
