import { history, redo, undo } from 'prosemirror-history';
import { Fragment, type Node, Slice } from 'prosemirror-model';
import { type Command, EditorState, TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import {
  readDocumentFile,
  type StoredNode,
  type TemplateFile,
  writeDocumentFile,
} from '../model/index.js';
import { selectBody } from './editing-commands.js';
import {
  createEmptySectionRemoval,
  insertTemplateSection,
  listTemplateSectionInsertPoints,
  removeEmptyTemplateSections,
} from './section-insertion.js';

const paragraph = (value?: string): StoredNode =>
  value ? { type: 'paragraph', content: [{ type: 'text', text: value }] } : { type: 'paragraph' };

const TEMPLATE: TemplateFile = {
  formatVersion: 1,
  id: 'report',
  sections: [
    { name: 'cover', required: true, insertable: false },
    { name: 'summary', insertable: true, content: [paragraph('Summary text')] },
    { name: 'body', required: true },
    { name: 'appendix', insertable: true },
    { name: 'glossary', insertable: true, required: true },
  ],
};

const read = (...sections: { name: string | null; content: StoredNode[] }[]) =>
  readDocumentFile({ formatVersion: 1, sections }, documentSchema).doc;

// Each section as its name and its blocks' text.
const outline = (doc: Node) =>
  writeDocumentFile(doc).sections.map(
    (section) =>
      `${section.name ?? '-'}:${section.content
        .map((block) => (block.content ?? []).map((child) => child.text ?? '').join(''))
        .join(',')}`,
  );

// A state over the document, the caret in its first text.
function stateOf(doc: Node): EditorState {
  const state = EditorState.create({ doc });
  return state.apply(state.tr.setSelection(TextSelection.atStart(doc)));
}

function run(state: EditorState, command: Command): EditorState | null {
  let next: EditorState | null = null;
  const ran = command(state, (tr) => {
    next = state.apply(tr);
  });
  return ran ? next : null;
}

const DOC = () =>
  read(
    { name: 'cover', content: [paragraph('Cover')] },
    { name: 'body', content: [paragraph('Body')] },
    { name: null, content: [paragraph('Notes')] },
  );

describe('template-ordered sections', () => {
  it('DOCE-SECTIONS-2.5 adds a section where the template places it, whatever the caret', () => {
    const state = stateOf(DOC());
    const summary = run(state, insertTemplateSection(TEMPLATE, 'summary'));
    expect(summary && outline(summary.doc)).toEqual([
      'cover:Cover',
      'summary:Summary text',
      'body:Body',
      '-:Notes',
    ]);
    expect(summary?.selection.$from.parent.textContent).toBe('Summary text');
    // After the writer's own sections, which follow the body.
    const appendix = summary && run(summary, insertTemplateSection(TEMPLATE, 'appendix'));
    expect(appendix && outline(appendix.doc)).toEqual([
      'cover:Cover',
      'summary:Summary text',
      'body:Body',
      '-:Notes',
      'appendix:',
    ]);
  });

  it('DOCE-SECTIONS-2.5 inserts a template footnote with the body that its marker cites', () => {
    const note = {
      type: 'footnote',
      attrs: { id: 'note' },
      content: [{ type: 'text', text: 'Template note' }],
    };
    const template = {
      ...TEMPLATE,
      sections: [
        { name: 'notes', insertable: true, content: [{ type: 'paragraph', content: [note] }] },
      ],
    };
    const added = run(stateOf(DOC()), insertTemplateSection(template, 'notes'));
    if (!added) throw new Error('Missing inserted section');
    expect(
      writeDocumentFile(added.doc).sections.find((section) => section.name === 'notes')?.content[0]
        ?.content?.[0],
    ).toEqual(note);
  });

  it('DOCE-SECTIONS-2.5 refuses a section the document has, a required one and an unknown one', () => {
    const state = stateOf(DOC());
    const once = run(state, insertTemplateSection(TEMPLATE, 'summary'));
    expect(once && run(once, insertTemplateSection(TEMPLATE, 'summary'))).toBeNull();
    expect(run(state, insertTemplateSection(TEMPLATE, 'cover'))).toBeNull();
    expect(run(state, insertTemplateSection(TEMPLATE, 'glossary'))).toBeNull();
    expect(run(state, insertTemplateSection(TEMPLATE, 'missing'))).toBeNull();
  });

  it('DOCE-SECTIONS-2.5 takes out the insertable sections left empty, keeping one section', () => {
    const doc = read(
      { name: 'cover', content: [paragraph()] },
      { name: 'summary', content: [paragraph()] },
      { name: 'body', content: [paragraph('Body')] },
      { name: 'appendix', content: [paragraph('Kept')] },
    );
    const state = stateOf(doc);
    const cleaned = run(state, removeEmptyTemplateSections(TEMPLATE));
    expect(cleaned && outline(cleaned.doc)).toEqual(['cover:', 'body:Body', 'appendix:Kept']);
    expect(cleaned && run(cleaned, removeEmptyTemplateSections(TEMPLATE))).toBeNull();
    const only = stateOf(read({ name: 'summary', content: [paragraph()] }));
    expect(run(only, removeEmptyTemplateSections(TEMPLATE))).toBeNull();
  });

  it('DOCE-SECTIONS-2.7 takes out an insertable section the writer empties, in the same undo step', () => {
    const doc = read(
      { name: 'body', content: [paragraph('Body')] },
      { name: 'appendix', content: [paragraph('Gone')] },
    );
    const plugins = [history(), createEmptySectionRemoval({ template: () => TEMPLATE })];
    const state = EditorState.create({ doc, plugins });
    let gone = -1;
    doc.descendants((node, pos) => {
      if (node.isText && node.text === 'Gone') gone = pos;
    });
    const after = state.apply(state.tr.delete(gone, gone + 4));
    expect(outline(after.doc)).toEqual(['body:Body']);
    let restored = after;
    undo(after, (tr) => (restored = after.apply(tr)));
    expect(outline(restored.doc)).toEqual(['body:Body', 'appendix:Gone']);
    // A section added empty stays, as does one another writer empties.
    const added = EditorState.create({
      doc: read({ name: 'body', content: [paragraph('Body')] }),
      plugins,
    });
    const inserted = run(added, insertTemplateSection(TEMPLATE, 'appendix'));
    expect(inserted && outline(inserted.doc)).toEqual(['body:Body', 'appendix:']);
    const remote = EditorState.create({
      doc,
      plugins: [createEmptySectionRemoval({ template: () => TEMPLATE, isRemote: () => true })],
    });
    expect(outline(remote.apply(remote.tr.delete(gone, gone + 4)).doc)).toEqual([
      'body:Body',
      'appendix:',
    ]);
  });

  it.each(['typing', 'delete', 'cut', 'rich paste', 'type with an attribute update'])(
    'DOCE-SECTIONS-2.7 keeps insertable sections when Select All replaces their bodies by %s, including redo',
    (operation) => {
      const doc = read(
        { name: 'summary', content: [paragraph('First')] },
        { name: 'appendix', content: [paragraph('Last')] },
      );
      const plugins = [history(), createEmptySectionRemoval({ template: () => TEMPLATE })];
      const selected = run(EditorState.create({ doc, plugins }), selectBody);
      if (!selected) throw new Error('Missing body selection');
      const tr = selected.tr;
      const typed = operation === 'typing' || operation === 'type with an attribute update';
      if (typed) tr.insertText('Replacement');
      else if (operation === 'rich paste') {
        const rich = documentSchema.node('heading', null, documentSchema.text('Replacement'));
        tr.replaceSelection(new Slice(Fragment.from(rich), 0, 0)).setMeta('paste', true);
      } else tr.deleteSelection().setMeta('uiEvent', operation);
      if (operation === 'type with an attribute update') tr.setDocAttribute('direction', 'rtl');
      const changed = selected.apply(tr);
      const replacement = typed || operation === 'rich paste' ? 'Replacement' : '';
      expect(outline(changed.doc)).toEqual([`summary:${replacement}`, 'appendix:']);
      const before = run(changed, undo);
      expect(before?.doc.eq(doc)).toBe(true);
      expect(before && run(before, redo)?.doc.eq(changed.doc)).toBe(true);
    },
  );

  it('DOCE-SECTIONS-2.6 lists the insert points of the insertable sections a document lacks', () => {
    const doc = DOC();
    const points = listTemplateSectionInsertPoints(doc, TEMPLATE);
    expect(points.map((point) => point.name)).toEqual(['summary', 'appendix']);
    const cover = doc.child(0).nodeSize;
    expect(points[0]?.pos).toBe(cover);
    expect(points[1]?.pos).toBe(doc.content.size);
    const state = stateOf(doc);
    const added = run(state, insertTemplateSection(TEMPLATE, 'summary'));
    expect(
      added && listTemplateSectionInsertPoints(added.doc, TEMPLATE).map((p) => p.name),
    ).toEqual(['appendix']);
  });
});
