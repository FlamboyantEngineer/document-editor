import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { decorationAttrsIfAny, widgetElement } from '../../test/decorations.js';
import { documentSchema } from '../../test/document-markup.js';
import { expectInstance, expectPresent } from '../../test/narrowing.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { isString } from '../utils/value-guards.js';
import { specValue } from './decoration-spec.js';
import { compareVersions } from './version-compare.js';
import { createVersionChangeDecorations } from './version-decorations.js';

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
const link = (href: string): StoredNode => ({
  type: 'text',
  text: 'details',
  marks: [{ type: 'link', attrs: { href } }],
});
const read = (...content: StoredNode[]) =>
  readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema).doc;

// Each decoration's attributes, with the name of the node it starts on, deleted words left out.
function drawn(older: ProseMirrorNode, newer: ProseMirrorNode, display: 'markup' | 'bars') {
  const changes = compareVersions(older, newer);
  return createVersionChangeDecorations(newer, changes, display)
    .find()
    .filter((decoration) => specValue(decoration, 'insertedText', isString) === undefined)
    .map((decoration) => {
      const attrs = decorationAttrsIfAny(decoration);
      const node = newer.nodeAt(decoration.from);
      return `${node?.isText ? 'text' : String(node?.type.name)} ${JSON.stringify(attrs ?? null)}`;
    });
}

// The deleted words drawn in markup, each as its element's deletion, object and text.
function struck(older: ProseMirrorNode, newer: ProseMirrorNode) {
  const changes = compareVersions(older, newer);
  return createVersionChangeDecorations(newer, changes, 'markup')
    .find()
    .filter((decoration) => specValue(decoration, 'insertedText', isString) !== undefined)
    .map((decoration) => {
      const element = widgetElement(decoration, { dom: { ownerDocument: document } });
      const object = element.getAttribute('data-diff-object') ?? '-';
      return `${element.tagName.toLowerCase()} ${object} ${String(element.textContent)}`;
    });
}

const figure = (src: string, caption: string): StoredNode => ({
  type: 'figure',
  attrs: { id: 'f0000001', src, alt: 'Drawing', width: 30, height: 9 },
  content: [{ type: 'caption', attrs: { id: 'g0000001' }, content: [text(caption)] }],
});

const block = (source: string): StoredNode => ({
  type: 'mathBlock',
  attrs: { id: 'm0000001', source },
});

describe('objects in a comparison', () => {
  it('DOCE-VERSIONS-2.1 DOCE-VERSIONS-3.2 marks an equation whose text changed whole, never its words', () => {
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

  it.each(['', '👍', '👍👍'])('DOCE-VERSIONS-2.1 marks the replaced mention after %s', (emoji) => {
    const prefix = 'Approved ' + emoji + ' by ';
    const older = read(paragraph('a0000001', text(prefix), mention('grace', 'Grace'), text('.')));
    const newer = read(paragraph('a0000001', text(prefix), mention('ada', 'Ada'), text('.')));
    const [change] = compareVersions(older, newer);
    const positions: number[] = [];
    newer.descendants((node, pos) => {
      if (node.type.name === 'mention') positions.push(pos);
    });
    expect(change?.changedObjects).toEqual(positions);
    expect(drawn(older, newer, 'markup')).toEqual([
      'paragraph {"data-diff-change":"modification","data-diff-lines":"kept"}',
      'mention {"data-diff-line":"modification","data-diff-change":"modification","data-diff-object":"modification"}',
    ]);
    // The older object is drawn struck before it.
    expect(struck(older, newer)).toEqual(['del deletion @Grace']);
  });

  it.each(['', '👍', '👍👍'])('DOCE-VERSIONS-2.1 aligns links and deletions after %s', (emoji) => {
    const prefix = 'View ' + emoji + ' ';
    const older = read(paragraph('a0000001', text(prefix + 'old '), link('https://old.example')));
    const newer = read(paragraph('a0000001', text(prefix), link('https://new.example')));
    const changes = compareVersions(older, newer);
    const [change] = changes;
    const start = change?.positions[prefix.length];
    expect(change?.targets).toContain('link');
    expect(newer.nodeAt(expectPresent(start))?.text).toBe('details');
    const decorations = createVersionChangeDecorations(newer, changes, 'markup').find();
    const removed = decorations.find((decoration) =>
      specValue(decoration, 'insertedText', isString)?.includes('old'),
    );
    expect(removed?.from).toBe(start);
  });

  it('DOCE-VERSIONS-2.1 DOCE-VERSIONS-3.2 marks a display equation whole, with no lines', () => {
    expect(drawn(read(block('a^2')), read(block('a^3')), 'markup')).toEqual([
      'math_display {"data-diff-change":"modification","data-diff-object":"modification"}',
    ]);
    // As bars, it takes its bar alone.
    expect(drawn(read(block('a^2')), read(block('a^3')), 'bars')).toEqual([
      'math_display {"data-diff-change":"modification"}',
    ]);
  });

  it('DOCE-VERSIONS-2.1 marks a figure whose picture changed on the figure, a caption edit in its words', () => {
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
    const widget = expectPresent(
      createVersionChangeDecorations(newer, changes, 'markup')
        .find()
        .find((decoration) => specValue(decoration, 'insertedText', isString) === '￼'),
    );
    expect(specValue(widget, 'key', isString)).toMatch(/\|2\|Second\.$/);
    const element = expectInstance(
      widgetElement(widget, { dom: { ownerDocument: document } }),
      HTMLElement,
    );
    expect([element.title, element.getAttribute('data-diff-footnote-number')]).toEqual([
      'Second.',
      '2',
    ]);
  });
});
