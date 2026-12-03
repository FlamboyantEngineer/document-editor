import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema as schema } from '../../test/document-markup.js';
import type { DocumentFile } from '../model/format/document-format.js';
import { readDocumentFile } from '../model/format/document-format-convert.js';
import { BASE_TEMPLATE } from '../model/templates/base-template.js';
import { createContents } from './contents.js';
import { createDocumentEditing } from './document-editing.js';
import { assignElementIds, forEachStoredElement, withElementIds } from './element-ids.js';

const fixtures = join(dirname(fileURLToPath(import.meta.url)), '../../test/fixtures/documents');
const documents = readdirSync(fixtures)
  .filter((file) => file.endsWith('.json'))
  .sort()
  .map((file) => ({
    name: file.slice(0, -'.json'.length),
    file: JSON.parse(readFileSync(join(fixtures, file), 'utf8')) as DocumentFile,
  }));

// Ids made in order, with the calls counted.
function counter() {
  const made = { calls: 0 };
  const newId = () => {
    made.calls += 1;
    return made.calls.toString(16).padStart(8, '0');
  };
  return { made, newId };
}

// A document's elements without their ids, every other one without its author, and the third one
// with the first one's id, as a split leaves it.
function damaged(doc: ProseMirrorNode): ProseMirrorNode {
  const tr = EditorState.create({ doc }).tr;
  let index = 0;
  let first: unknown = null;
  forEachStoredElement(doc, (node, pos) => {
    first ??= node.attrs.dataId;
    const dataId = index % 3 === 2 ? first : index % 3 === 1 ? node.attrs.dataId : null;
    const dataAuthor = index % 2 === 0 ? null : node.attrs.dataAuthor;
    tr.setNodeMarkup(pos, null, { ...node.attrs, dataId, dataAuthor });
    index += 1;
  });
  return tr.doc;
}

const cases = documents.flatMap(({ name, file }) => {
  const { doc } = readDocumentFile(file, schema);
  return [
    { name, doc },
    { name: `${name}, damaged`, doc: damaged(doc) },
  ];
});

describe('withElementIds', () => {
  it.each(cases)('DOCE-EDITING-1.1 gives $name the ids assignElementIds gives', ({ doc }) => {
    const steps = counter();
    const tr = EditorState.create({ doc }).tr;
    const changed = assignElementIds(tr, { author: 'writer', newId: steps.newId });
    const pure = counter();
    const identified = withElementIds(doc, { author: 'writer', newId: pure.newId });
    expect(identified.eq(tr.doc)).toBe(true);
    expect(pure.made.calls).toBe(steps.made.calls);
    expect(identified === doc).toBe(!changed);
  });

  it.each(cases)(
    'DOCE-EDITING-1.1 opens $name as an editor does after the ids change',
    ({ name, doc }) => {
      const template = () => BASE_TEMPLATE;
      const plugins = () => [
        createContents({ template }),
        ...createDocumentEditing(schema, { template, author: () => 'lab' }),
      ];
      const before = EditorState.create({ doc, plugins: plugins() });
      const tr = before.tr;
      assignElementIds(tr, { newId: counter().newId });
      const stepped = before.apply(tr.setMeta('addToHistory', false));
      const opened = EditorState.create({
        doc: withElementIds(doc, { newId: counter().newId }),
        plugins: plugins(),
      });
      // The ids' steps touch every table, naming its columns (DOCE-TABLES-1.8), and the table
      // editing fixes a table's column widths when they disagree, as the merged cells' do; a
      // document that opens with its ids has its tables fixed on their first edit.
      expect(opened.doc.eq(stepped.doc)).toBe(!name.startsWith('table-merged-cells'));
    },
  );
});
