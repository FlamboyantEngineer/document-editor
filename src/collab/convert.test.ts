// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyUpdate,
  createAbsolutePositionFromRelativePosition,
  createRelativePositionFromTypeIndex,
  Doc,
  encodeStateAsUpdate,
  type Transaction,
  Type,
} from '@y/y';
import { EditorState } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { headlessEditor, readFixture } from '../../test/collab-fixtures.js';
import { documentSchema as schema } from '../../test/document-markup.js';
import { expectInstance, expectPresent } from '../../test/narrowing.js';
import { parseDocumentFile } from '../../test/stored-files.js';
import { createDocumentSections, documentSectionsKey } from '../engine/document-sections.js';
import { withElementIds } from '../engine/element-ids.js';
import type { DocumentFile, StoredNode, StoredSection } from '../model/format/document-format.js';
import { readDocumentFile } from '../model/format/document-format-convert.js';
import { writeDocumentFile } from '../model/format/document-format-write.js';
import type { TemplateFile } from '../model/format/template-format.js';
import { BASE_TEMPLATE } from '../model/templates/base-template.js';
import {
  COMMENTS_TYPE,
  decodeRoomDocument,
  encodeRoomDocument,
  META_TYPE,
  readRoomDocument,
  updateRoomDocument,
  writeRoomDocument,
} from './convert.js';
import { readContent } from './delta.js';
import { flowBlocksOf } from './flow.js';

const fixtures = join(import.meta.dirname, '../../test/fixtures/documents');
const documents = readdirSync(fixtures)
  .filter((file) => file.endsWith('.json'))
  .sort()
  .map((file) => ({
    name: file.slice(0, -'.json'.length),
    file: parseDocumentFile(readFileSync(join(fixtures, file), 'utf8'), file),
  }));

// The stored document as the editor opens it: an element without its own id given one
// (`withElementIds`), with ids made by `newId`.
function asOpened(file: DocumentFile, newId: () => string): DocumentFile {
  const { doc } = readDocumentFile(file, schema);
  const opened = withElementIds(doc, { newId });
  return opened === doc ? file : writeDocumentFile(opened, { template: file.template ?? null });
}

const sequence = () => {
  let next = 0;
  return () => `ffff${(next++).toString(16).padStart(4, '0')}`;
};

const paragraph = (id: string, text: string) => ({
  type: 'paragraph',
  attrs: { id },
  content: [{ type: 'text', text }],
});
const small = (content: StoredNode[]): DocumentFile => ({
  formatVersion: 1,
  template: { id: 'report', revision: '3' },
  sections: [{ name: null, content }],
});

describe('room conversion', () => {
  it('DOCE-COLLAB-6.2 converts without DOM globals', () => {
    expect('document' in globalThis).toBe(false);
    expect('window' in globalThis).toBe(false);
  });

  it.each(documents)(
    'DOCE-COLLAB-6.2 round-trips the regression document $name through a room',
    ({ file }) => {
      const read = decodeRoomDocument(encodeRoomDocument(file, { schema, newId: sequence() }), {
        schema,
      });
      // Elements the editor gives an id when it opens the document (inline atoms, the paragraph
      // of an empty section) take theirs in the seed; every other document comes back unchanged.
      expect(read).toEqual(asOpened(file, sequence()));
    },
  );

  it('DOCE-COLLAB-6.2 DOCE-EMBEDS-1.4 keeps every attribute of an inline embed through a room, twice', () => {
    const file = small([
      {
        type: 'paragraph',
        attrs: { id: 'a0000001' },
        content: [
          { type: 'text', text: 'Total ' },
          {
            type: 'embed_inline',
            attrs: {
              id: 'e0000001',
              kind: 'cell',
              source: 'book!B2',
              snapshot: 'r1',
              label: 'B2',
              pinned: true,
              text: '42',
            },
          },
        ],
      },
    ]);
    const once = decodeRoomDocument(encodeRoomDocument(file, { schema, newId: sequence() }), {
      schema,
    });
    if (!once) throw new Error('The room holds the document');
    const twice = decodeRoomDocument(encodeRoomDocument(once, { schema, newId: sequence() }), {
      schema,
    });
    expect(once).toEqual(file);
    expect(JSON.stringify(twice)).toBe(JSON.stringify(once));
  });

  it('DOCE-COLLAB-6.2 keeps every attribute of a citation, an abbreviation and an embed through a room, twice', () => {
    const { doc } = readDocumentFile(
      small([
        paragraph('a0000001', 'See PWR-100 and GSE.'),
        {
          type: 'embed',
          attrs: { id: 'a0000002', kind: 'record', source: 'r-1', snapshot: 's-2', label: 'Rig' },
          content: [paragraph('a0000003', 'Held.')],
        },
      ]),
      schema,
    );
    const { reference } = schema.marks;
    const { abbreviation_reference: abbreviation } = schema.nodes;
    if (!reference || !abbreviation) throw new Error('The schema has references and abbreviations');
    const cited = reference.create({
      refType: 'catalogue-entry',
      targetId: 'doc-7',
      subTarget: 'clause-4',
      includeRevision: true,
      referenceBaseline: JSON.stringify({ version: 1, documentId: 'doc-7', numbering: 'PWR-100' }),
      libraryRevisionId: 'pwr-100@B',
      libraryLabel: 'PWR-100 Rev B',
      docPublisher: 'Standards office',
      docNumber: 'PWR-100',
      docRevision: 'Rev B',
      docTitle: 'Power interface',
      docAuthors: 'A. Writer',
      docPages: '4-7',
    });
    let at = -1;
    doc.descendants((node, pos) => {
      if (at < 0 && node.isText) at = pos + (node.text?.indexOf('PWR-100') ?? 0);
      return at < 0;
    });
    const marked = EditorState.create({ doc })
      .tr.addMark(at, at + 'PWR-100'.length, cited)
      .replaceWith(
        at + 'PWR-100 and '.length,
        at + 'PWR-100 and GSE'.length,
        abbreviation.create({
          entryId: 'glossary-gse',
          display: 'short',
          abbr: 'GSE',
          expansion: 'Ground support equipment',
        }),
      );
    const file = writeDocumentFile(marked.doc, { template: { id: 'report', revision: '3' } });
    const once = decodeRoomDocument(encodeRoomDocument(file, { schema, newId: sequence() }), {
      schema,
    });
    if (!once) throw new Error('The room holds the document');
    const twice = decodeRoomDocument(encodeRoomDocument(once, { schema, newId: sequence() }), {
      schema,
    });
    // The inline atom takes its id in the seed, as the editor gives it one on opening.
    expect(once).toEqual(asOpened(file, sequence()));
    expect(JSON.stringify(twice)).toBe(JSON.stringify(once));
    expect(JSON.stringify(once)).toContain('"text":"PWR-100","marks"');
    expect(JSON.stringify(once)).toContain('"targetRevision":"pwr-100@B"');
  });

  it('DOCE-COLLAB-6.2 gives an element without an id one in the seed', () => {
    let next = 0;
    const newId = () => `0000000${String(++next)}`;
    const read = decodeRoomDocument(
      encodeRoomDocument(small([{ type: 'paragraph', content: [{ type: 'text', text: 'A' }] }]), {
        schema,
        newId,
      }),
      { schema },
    );
    expect(read?.sections[0]?.content).toEqual([paragraph('00000001', 'A')]);
  });

  it('DOCE-COLLAB-6.2 keeps the template pin and format version in meta', () => {
    const file = small([paragraph('a0000001', 'Alpha')]);
    const doc = new Doc();
    writeRoomDocument(doc, file, { schema });
    expect(doc.get(META_TYPE).getAttrs()).toEqual({
      formatVersion: 1,
      template: { id: 'report', revision: '3' },
    });
    expect(doc.get(COMMENTS_TYPE).getAttrs()).toEqual({});
    expect(readRoomDocument(doc, { schema })).toEqual(file);
  });

  it('DOCE-COLLAB-6.2 keeps the room’s template pin independent of stored document copies', () => {
    const template = { id: 'report', revision: '3' };
    const file = { ...small([paragraph('a0000001', 'Alpha')]), template };
    const doc = new Doc();
    writeRoomDocument(doc, file, { schema });
    template.revision = '4';
    const read = expectPresent(readRoomDocument(doc, { schema })?.template);
    expect(read.revision).toBe('3');
    read.revision = '5';
    expect(readRoomDocument(doc, { schema })?.template?.revision).toBe('3');
    doc.destroy();
  });

  it('DOCE-COLLAB-6.2 reads a room changed after its seed', () => {
    const doc = new Doc();
    writeRoomDocument(doc, small([paragraph('a0000001', 'Alpha')]), { schema });
    const other = new Doc();
    applyUpdate(other, encodeStateAsUpdate(doc));
    other.get(META_TYPE).setAttr('template', null);
    const read = decodeRoomDocument(encodeStateAsUpdate(other), { schema });
    expect(read?.template).toBeNull();
    expect(read?.sections).toEqual(small([paragraph('a0000001', 'Alpha')]).sections);
  });

  it('DOCE-COLLAB-6.2 refuses to seed a room that holds a document', () => {
    const doc = new Doc();
    const file = small([paragraph('a0000001', 'Alpha')]);
    writeRoomDocument(doc, file, { schema });
    expect(() => writeRoomDocument(doc, file, { schema })).toThrow(/already holds/);
  });

  it('DOCE-COLLAB-6.2 refuses a room of another format version', () => {
    const doc = new Doc();
    writeRoomDocument(doc, small([paragraph('a0000001', 'Alpha')]), { schema });
    doc.get(META_TYPE).setAttr('formatVersion', 2);
    expect(() => readRoomDocument(doc, { schema })).toThrow(/format version 2/);
  });

  it('DOCE-COLLAB-6.2 reads an empty room as no document', () => {
    expect(decodeRoomDocument(encodeStateAsUpdate(new Doc()), { schema })).toBeNull();
  });
});

const headers = (state: EditorState) => {
  const found: [string, unknown][] = [];
  state.doc.descendants((node) => {
    if (node.type.name === 'page_header') found.push([node.textContent, node.attrs.editable]);
    return node.type.name !== 'page_content';
  });
  return found;
};

// A writer in the room whose editor sets its headers and footers from the template.
function writer(start: DocumentFile, template: () => TemplateFile) {
  const doc = seeded(start);
  const editor = headlessEditor(readFixture(start), {
    doc,
    manual: true,
    plugins: [createDocumentSections({ template })],
  });
  editor.runScheduled();
  editor.dispatch(editor.state.tr.setMeta(documentSectionsKey, true));
  editor.runScheduled();
  return { doc, editor };
}

const section = (name: string | null, id: string) => ({
  name,
  content: [paragraph(id, `Text ${id}`)],
});

const plain = (value: string) => ({
  type: 'paragraph',
  content: [{ type: 'text', text: value }],
});

// The shared type and index of a unit of the paragraph at `index` in the room's first page, in
// the page's flow (DOCE-COLLAB-6.10).
const placeIn = (doc: Doc, index: number, offset: number) => {
  let page: Type = doc.get('content');
  for (const step of [0, 0, 1]) {
    const child: unknown = page.get(step);
    page = expectInstance(child, Type);
  }
  const block = flowBlocksOf(schema, page)[index];
  if (!block) throw new Error(`No block ${String(index)}.`);
  return { type: page, index: block.start + 1 + offset };
};

const peerOf = (doc: Doc): Doc => {
  const peer = new Doc();
  applyUpdate(peer, encodeStateAsUpdate(doc));
  return peer;
};

function seeded(file: DocumentFile): Doc {
  const doc = new Doc();
  writeRoomDocument(doc, file, { schema });
  return doc;
}
const file = (sections: StoredSection[], revision = '3'): DocumentFile => ({
  formatVersion: 1,
  template: { id: 'report', revision },
  sections,
});

describe('room updates', () => {
  const three = small([
    paragraph('a0000001', 'Alpha'),
    paragraph('a0000002', 'Beta'),
    paragraph('a0000003', 'Gamma'),
  ]);
  const changed = small([
    paragraph('a0000001', 'Alpha, changed'),
    paragraph('a0000002', 'Beta'),
    paragraph('a0000003', 'Gamma'),
  ]);

  it('DOCE-COLLAB-6.5 writes only what changed, as one transaction under its origin', () => {
    const doc = seeded(three);
    const place = placeIn(doc, 2, 3);
    const position = createRelativePositionFromTypeIndex(place.type, place.index);
    const origins: unknown[] = [];
    doc.on('afterTransaction', (transaction: Transaction) => origins.push(transaction.origin));
    updateRoomDocument(doc, changed, { schema, origin: 'server' });
    expect(origins).toEqual(['server']);
    expect(readRoomDocument(doc, { schema })).toEqual(changed);
    // The paragraphs it did not change are the same shared types, so places in them hold.
    const absolute = createAbsolutePositionFromRelativePosition(position, doc);
    expect(absolute?.type).toBe(placeIn(doc, 2, 3).type);
    expect(absolute?.index).toBe(placeIn(doc, 2, 3).index);
  });

  it('DOCE-COLLAB-6.5 DOCE-SCHEMA-3.14 refuses a figure without its size, or keeps it whole as stored', () => {
    const doc = seeded(three);
    const before = encodeStateAsUpdate(doc);
    const figure = {
      type: 'figure',
      attrs: { id: 'f0000001', src: 'a.png' },
      content: [{ type: 'caption' }],
    };
    const unsized = small([paragraph('a0000001', 'Alpha'), figure]);
    // Under the default policy the write throws, naming it, and the room is as it was.
    expect(() => updateRoomDocument(doc, unsized, { schema, origin: 'server' })).toThrow(
      'figure has no width or height',
    );
    expect(encodeStateAsUpdate(doc)).toEqual(before);
    // Kept, it is a placeholder in the room that reads back as it was stored, never a figure
    // with a size made up for it.
    updateRoomDocument(doc, unsized, { schema, origin: 'server', unknown: 'keep' });
    expect(readRoomDocument(doc, { schema })).toEqual(unsized);
    expect(JSON.stringify(readContent(schema, doc.get('content'))?.toJSON())).toContain(
      '"type":"kept_block"',
    );
  });

  it('DOCE-COLLAB-6.5 reaches an editor in the room as one change', () => {
    const doc = seeded(three);
    const editor = headlessEditor(readFixture(three), { doc, manual: true });
    editor.runScheduled();
    const before = editor.dispatched.length;
    updateRoomDocument(doc, changed, { schema, origin: 'server' });
    editor.runScheduled();
    expect(editor.dispatched.length).toBe(before + 1);
    expect(writeDocumentFile(editor.state.doc, { template: changed.template ?? null })).toEqual(
      changed,
    );
    editor.destroy();
  });

  it('DOCE-COLLAB-6.5 keeps a replacement template pin independent of the caller’s file', () => {
    const doc = seeded(three);
    const template = { id: 'report', revision: '4' };
    updateRoomDocument(doc, { ...changed, template }, { schema });
    template.revision = '5';
    expect(readRoomDocument(doc, { schema })?.template?.revision).toBe('4');
    doc.destroy();
  });

  it('DOCE-COLLAB-6.5 keeps the page headers and footers the writers set, while their settings hold', () => {
    const doc = seeded(three);
    const editor = headlessEditor(readFixture(three), { doc, manual: true });
    editor.runScheduled();
    // A writer's editor sets its regions read-only, as the template's regions are drawn.
    const tr = editor.state.tr;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'page_header' || node.type.name === 'page_footer')
        tr.setNodeAttribute(pos, 'editable', false);
      return node.type.name !== 'page_content';
    });
    editor.dispatch(tr);
    editor.runScheduled();
    updateRoomDocument(doc, changed, { schema, origin: 'server' });
    editor.runScheduled();
    const regions: unknown[] = [];
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'page_header' || node.type.name === 'page_footer')
        regions.push(node.attrs.editable);
      return node.type.name !== 'page_content';
    });
    expect(regions).toEqual([false, false]);
    expect(readRoomDocument(doc, { schema })).toEqual(changed);
    editor.destroy();
  });

  describe('page headers after a server write', () => {
    const named: TemplateFile = {
      ...BASE_TEMPLATE,
      id: 'report',
      header: { content: [plain('Main')] },
      sections: [{ name: 'annex', header: { content: [plain('Annex')] } }],
    };
    const other: TemplateFile = { ...named, header: { content: [plain('Other')] } };
    const two = file([section(null, 'b0000001'), section('annex', 'b0000002')]);

    it('DOCE-COLLAB-6.5 keeps derived headers when a server transmits the same pin in another key order', () => {
      const { doc, editor } = writer(two, () => named);
      const before = headers(editor.state);
      updateRoomDocument(
        doc,
        { ...two, template: { revision: '3', id: 'report' } },
        { schema, origin: 'server' },
      );
      editor.runScheduled();
      expect(headers(editor.state)).toEqual(before);
      editor.destroy();
    });

    it('DOCE-COLLAB-6.5 keeps derived headers when a server reorders a section’s settings', () => {
      const body = section(null, 'b0000001');
      const content = [plain('Own header')];
      const before = file([{ ...body, header: { inherit: true, content } }]);
      const { doc, editor } = writer(before, () => named);
      expect(headers(editor.state)).toEqual([['Main', false]]);
      const reordered = file([{ ...body, header: { content, inherit: true } }]);
      const priorUpdate = encodeStateAsUpdate(doc);
      updateRoomDocument(doc, reordered, { schema, origin: 'server' });
      editor.runScheduled();
      expect(headers(editor.state)).toEqual([['Main', false]]);
      expect(encodeStateAsUpdate(doc)).toEqual(priorUpdate);
      const changed = file([
        {
          ...body,
          header: { content, inherit: true },
          content: [paragraph('b0000001', 'Updated body')],
        },
      ]);
      updateRoomDocument(doc, changed, { schema, origin: 'server' });
      editor.runScheduled();
      expect(headers(editor.state)).toEqual([['Main', false]]);
      const saved = expectPresent(readRoomDocument(doc, { schema })?.sections[0]);
      expect(Object.keys(saved.header ?? {})).toEqual(['inherit', 'content']);
      expect(saved.content).toEqual([paragraph('b0000001', 'Updated body')]);
      editor.destroy();
      doc.destroy();
    });

    it('DOCE-COLLAB-6.5 takes a renamed section’s header from the template', () => {
      const { doc, editor } = writer(two, () => named);
      expect(headers(editor.state)).toEqual([
        ['Main', false],
        ['Annex', false],
      ]);
      const renamed = file([section('annex', 'b0000001'), section(null, 'b0000002')]);
      updateRoomDocument(doc, renamed, { schema, origin: 'server', pageTemplate: named });
      editor.runScheduled();
      expect(headers(editor.state)).toEqual([
        ['Annex', false],
        ['Main', false],
      ]);
      expect(readRoomDocument(doc, { schema })).toEqual(renamed);
      editor.destroy();
    });

    it('DOCE-COLLAB-6.5 takes the headers from the template when sections are added or moved', () => {
      const { doc, editor } = writer(two, () => named);
      const added = file([
        section('annex', 'b0000003'),
        section(null, 'b0000001'),
        section('annex', 'b0000002'),
      ]);
      updateRoomDocument(doc, added, { schema, origin: 'server', pageTemplate: named });
      editor.runScheduled();
      expect(headers(editor.state)).toEqual([
        ['Annex', false],
        ['Main', false],
        ['Annex', false],
      ]);
      editor.destroy();
    });

    it('DOCE-COLLAB-6.5 takes the headers from a template the write changes to', () => {
      let template = named;
      const { doc, editor } = writer(two, () => template);
      template = other;
      updateRoomDocument(doc, file(two.sections, '4'), {
        schema,
        origin: 'server',
        pageTemplate: other,
      });
      editor.runScheduled();
      expect(headers(editor.state)).toEqual([
        ['Other', false],
        ['Annex', false],
      ]);
      editor.destroy();
    });

    it('DOCE-COLLAB-6.5 does not use a template its pin does not name', () => {
      const { doc, editor } = writer(two, () => named);
      const renamed = file([section('annex', 'b0000001'), section(null, 'b0000002')]);
      updateRoomDocument(doc, renamed, {
        schema,
        origin: 'server',
        pageTemplate: { ...named, id: 'memo' },
      });
      editor.runScheduled();
      expect(headers(editor.state).map(([value]) => value)).not.toContain('Annex');
      editor.destroy();
    });

    it('DOCE-COLLAB-6.5 without the template, leaves a changed section’s regions as stored', () => {
      const { doc, editor } = writer(two, () => named);
      const renamed = file([section('annex', 'b0000001'), section(null, 'b0000002')]);
      updateRoomDocument(doc, renamed, { schema, origin: 'server' });
      editor.runScheduled();
      expect(headers(editor.state).map(([value]) => value)).not.toContain('Main');
      editor.destroy();
    });
  });

  it('DOCE-COLLAB-6.5 keeps a writer’s concurrent change in another block', () => {
    const doc = seeded(three);
    const peer = peerOf(doc);
    const place = placeIn(peer, 1, 4);
    place.type.insert(place.index, '!');
    updateRoomDocument(doc, changed, { schema });
    applyUpdate(doc, encodeStateAsUpdate(peer));
    applyUpdate(peer, encodeStateAsUpdate(doc));
    const read = readRoomDocument(doc, { schema });
    expect(read?.sections[0]?.content).toEqual([
      paragraph('a0000001', 'Alpha, changed'),
      paragraph('a0000002', 'Beta!'),
      paragraph('a0000003', 'Gamma'),
    ]);
    expect(readRoomDocument(peer, { schema })).toEqual(read);
  });

  it('DOCE-COLLAB-6.5 writes nothing for an unchanged document and updates the pin alone', () => {
    const doc = seeded(three);
    let updates = 0;
    doc.on('update', () => (updates += 1));
    updateRoomDocument(doc, three, { schema });
    expect(updates).toBe(0);
    updateRoomDocument(doc, { ...three, template: null }, { schema });
    expect(updates).toBe(1);
    expect(doc.get(META_TYPE).getAttr('template')).toBeNull();
  });

  it('DOCE-COLLAB-6.5 writes the whole document into a room that holds none', () => {
    const doc = new Doc();
    updateRoomDocument(doc, three, { schema });
    expect(readRoomDocument(doc, { schema })).toEqual(three);
  });

  it('DOCE-COLLAB-6.5 refuses a room of another format version', () => {
    const doc = seeded(three);
    doc.get(META_TYPE).setAttr('formatVersion', 2);
    expect(() => updateRoomDocument(doc, changed, { schema })).toThrow(/format version 2/);
  });
});
