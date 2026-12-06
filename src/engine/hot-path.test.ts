import { Node } from 'prosemirror-model';
import { EditorState, type Plugin } from 'prosemirror-state';
import { DecorationSet } from 'prosemirror-view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { expectInstance } from '../../test/narrowing.js';
import {
  BASE_TEMPLATE,
  readDocumentFile,
  type StoredNode,
  type TemplateFile,
} from '../model/index.js';
import { isString } from '../utils/value-guards.js';
import { createCustomStyles } from './custom-styles.js';
import { specValue } from './decoration-spec.js';
import { createDocumentSections } from './document-sections.js';
import { createDynamicTemplates } from './dynamic-templates.js';
import { createParagraphNumbering } from './paragraph-numbering.js';
import { createVersionChanges, listVersionChanges } from './version-changes.js';

// The keystroke hot path: plugins whose state follows the whole document skip walking it for a
// change that only types text.

const paragraph = (value: string): StoredNode => ({
  type: 'paragraph',
  content: value ? [{ type: 'text', text: value }] : [],
});

const TEMPLATE: TemplateFile = {
  ...BASE_TEMPLATE,
  styles: { ...BASE_TEMPLATE.styles, custom: { note: { italic: true } } },
  sections: [{ name: 'appendix', placeholder: [paragraph('Write the appendix')] }],
};

const READ = readDocumentFile(
  {
    formatVersion: 1,
    sections: [
      {
        name: null,
        content: [
          paragraph('Plain text'),
          { type: 'templateBlock', attrs: { source: '<p>Block</p>' } },
          paragraph('Noted'),
        ],
      },
      { name: 'appendix', content: [paragraph('')] },
    ],
  },
  documentSchema,
).doc;

const positionOf = (doc: Node, value: string) => {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text === value) found = pos;
  });
  return found;
};

// The template with its paragraphs numbered.
const NUMBERED: TemplateFile = {
  ...TEMPLATE,
  styles: { ...TEMPLATE.styles, paragraph: { numbering: { format: '1.', enabled: true } } },
};

// The second paragraph in the custom style.
const DOC = EditorState.create({ doc: READ }).apply(
  EditorState.create({ doc: READ }).tr.setNodeAttribute(
    positionOf(READ, 'Noted') - 1,
    'className',
    'note',
  ),
).doc;

const PLUGINS = (): Plugin[] => [
  createCustomStyles({ template: () => TEMPLATE }),
  createDocumentSections({ template: () => TEMPLATE }),
  createDynamicTemplates(),
  createParagraphNumbering({ template: () => NUMBERED }),
];
const walked = (node: Node) => node.type.name === 'doc' || node.type.name === 'page_section';

// Counts the walks over the document and its sections while a change applies.
function walksDuring(state: EditorState, change: (state: EditorState) => EditorState) {
  const descendants = vi.spyOn(Node.prototype, 'descendants');
  const forEach = vi.spyOn(Node.prototype, 'forEach');
  const next = change(state);
  const count = [...descendants.mock.contexts, ...forEach.mock.contexts].filter((node) =>
    walked(expectInstance(node, Node)),
  ).length;
  descendants.mockRestore();
  forEach.mockRestore();
  return { next, count };
}

afterEach(() => {
  vi.restoreAllMocks();
});

const version = (...content: StoredNode[]) =>
  readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema).doc;

const identified = (id: string, value: string): StoredNode => ({
  ...paragraph(value),
  attrs: { id },
});

describe('keystroke hot path', () => {
  it('DOCE-EDITING-3.4 DOCE-NUMBERING-6.6 types text without walking the document for custom styles, sections, template blocks and paragraph numbers', () => {
    const state = EditorState.create({ doc: DOC, plugins: PLUGINS() });
    const at = positionOf(DOC, 'Noted') + 2;
    const { next, count } = walksDuring(
      state,
      (from) =>
        // Through every plugin's filter and appended changes, as a view applies it.
        from.applyTransaction(from.tr.insertText('x', at).insertText('y', at + 1)).state,
    );
    expect(count).toBe(0);
    const fresh = EditorState.create({ doc: next.doc, plugins: PLUGINS() });
    // The plugins whose state follows the document; a template block's is the document itself.
    for (const plugin of fresh.plugins.filter((each) => each.spec.state)) {
      const kept = expectInstance<unknown, DecorationSet>(
        plugin.getState(next),
        DecorationSet,
      ).find();
      const built = expectInstance<unknown, DecorationSet>(
        plugin.getState(fresh),
        DecorationSet,
      ).find();
      expect(kept.map((each) => [each.from, each.to])).toEqual(
        built.map((each) => [each.from, each.to]),
      );
    }
  });

  it('DOCE-EDITING-3.4 walks the document again for a change that is not only text', () => {
    const state = EditorState.create({ doc: DOC, plugins: PLUGINS() });
    const at = positionOf(DOC, 'Plain text') + 5;
    expect(walksDuring(state, (from) => from.apply(from.tr.split(at))).count).toBeGreaterThan(0);
  });

  it('DOCE-EDITING-3.4 redraws a section placeholder when typing fills or empties its block', () => {
    const state = EditorState.create({ doc: DOC, plugins: PLUGINS() });
    const sections = state.plugins[1];
    const placeholders = (current: EditorState) =>
      expectInstance<unknown, DecorationSet>(sections?.getState(current), DecorationSet)
        .find()
        .filter((decoration) =>
          String(specValue(decoration, 'key', isString)).startsWith('placeholder'),
        );
    const appendix = DOC.child(0).nodeSize;
    let blockAt = -1;
    DOC.nodesBetween(appendix, DOC.content.size, (node, pos) => {
      if (blockAt < 0 && node.type.name === 'paragraph') blockAt = pos;
    });
    expect(placeholders(state)).toHaveLength(1);
    const typed = state.apply(state.tr.insertText('A', blockAt + 1));
    expect(placeholders(typed)).toHaveLength(0);
    const cleared = typed.apply(typed.tr.delete(blockAt + 1, blockAt + 2));
    expect(placeholders(cleared)).toHaveLength(1);
  });

  it('DOCE-VERSIONS-2.5 types text while changes show without reading either version again', () => {
    const older = version(identified('a0000001', 'Plain text'), identified('a0000002', 'Noted'));
    const newer = version(
      identified('a0000001', 'Plain text'),
      identified('a0000002', 'Noted twice'),
    );
    const state = EditorState.create({
      doc: newer,
      plugins: [createVersionChanges({ previous: () => older })],
    });
    const at = positionOf(newer, 'Plain text') + 2;
    // Reading a version walks its descendants.
    const descendants = vi.spyOn(Node.prototype, 'descendants');
    const next = state.apply(state.tr.insertText('x', at));
    expect(
      descendants.mock.contexts.filter((node) => expectInstance(node, Node).type.name === 'doc'),
    ).toEqual([]);
    expect(listVersionChanges(next).map((change) => change.text)).toEqual([
      'Plxain text',
      'Noted twice',
    ]);
  });
});
