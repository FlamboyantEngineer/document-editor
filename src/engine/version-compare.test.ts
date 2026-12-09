import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Node } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { readFixture } from '../../test/collab-fixtures.js';
import { decorationAttrsIfAny, isProseMirrorNode } from '../../test/decorations.js';
import { documentSchema } from '../../test/document-markup.js';
import { seededRandom } from '../../test/seeded-random.js';
import { parseDocumentFile } from '../../test/stored-files.js';
import {
  assignStoredIds,
  createPreviousTemplatePreview,
  createTemplatePreview,
  readDocumentFile,
  type StoredNode,
} from '../model/index.js';
import { isNumber, isString } from '../utils/value-guards.js';
import { specValue } from './decoration-spec.js';
import { diffText } from './text-diff.js';
import {
  createVersionChanges,
  listVersionChanges,
  refreshVersionChanges,
} from './version-changes.js';
import { compareVersions, compareWithOlder, readOlderVersion } from './version-compare.js';
import { createVersionChangeDecorations, listChangeLineMarks } from './version-decorations.js';

const paragraph = (
  id: string,
  value: string,
  attrs: NonNullable<StoredNode['attrs']> = {},
): StoredNode => ({
  type: 'paragraph',
  attrs: { id, ...attrs },
  content: value ? [{ type: 'text', text: value }] : [],
});
const read = (...content: StoredNode[]) =>
  readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema).doc;

const summary = (older: StoredNode[], newer: StoredNode[]) =>
  compareVersions(read(...older), read(...newer)).map(({ kind, id, text }) => [kind, id, text]);

const keys = (older: StoredNode, newer: StoredNode) => {
  const doc = read(newer);
  const changes = compareVersions(read(older), doc, { suggestions: 'accepted' });
  return createVersionChangeDecorations(doc, changes, 'markup')
    .find()
    .map((decoration) => String(specValue(decoration, 'key', isString) ?? ''));
};

describe('comparing versions', () => {
  it('DOCE-VERSIONS-1.1 finds inserted, deleted and modified blocks by element id', () => {
    const older = [
      paragraph('a0000001', 'Alpha'),
      paragraph('a0000002', 'Blue'),
      paragraph('a0000003', 'Gamma'),
    ];
    const newer = [
      paragraph('a0000001', 'Alpha'),
      paragraph('a0000004', 'New'),
      paragraph('a0000003', 'Gamma ray'),
    ];
    expect(summary(older, newer)).toEqual([
      ['insertion', 'a0000004', 'New'],
      ['deletion', 'a0000002', 'Blue'],
      ['modification', 'a0000003', 'Gamma ray'],
    ]);
    expect(summary(older, older)).toEqual([]);
  });

  it('DOCE-VERSIONS-1.2 tells a moved block and a formatting change from an edit', () => {
    const older = [
      paragraph('a0000001', 'One'),
      paragraph('a0000002', 'Two'),
      paragraph('a0000003', 'Three'),
    ];
    const newer = [
      paragraph('a0000002', 'Two'),
      {
        type: 'paragraph',
        attrs: { id: 'a0000003' },
        content: [{ type: 'text', text: 'Three', marks: [{ type: 'strong' }] }],
      },
      paragraph('a0000001', 'One'),
    ];
    expect(summary(older, newer)).toEqual([
      ['formatting', 'a0000003', 'Three'],
      ['move', 'a0000001', 'One'],
    ]);
  });

  it('DOCE-VERSIONS-1.2 counts a changed kind or object as a modification, a changed look as formatting', () => {
    const older = [
      paragraph('a0000001', 'One'),
      paragraph('a0000002', 'Two'),
      { type: 'figure', attrs: { id: 'a0000003', src: 'one.png', width: 100, height: 50 } },
    ];
    const newer = [
      paragraph('a0000001', 'One', { level: 2 }),
      paragraph('a0000002', 'Two', { style: 'lead' }),
      { type: 'figure', attrs: { id: 'a0000003', src: 'two.png', width: 100, height: 50 } },
    ];
    expect(summary(older, newer).map(([kind]) => kind)).toEqual([
      'modification',
      'formatting',
      'modification',
    ]);
    const resized = [
      { type: 'figure', attrs: { id: 'a0000003', src: 'one.png', width: 200, height: 50 } },
    ];
    expect(summary(older.slice(2), resized).map(([kind]) => kind)).toEqual(['formatting']);
  });

  it('DOCE-VERSIONS-1.3 places a deleted block before the next kept block, or after the last', () => {
    const doc = read(paragraph('a0000001', 'One'));
    const [before] = compareVersions(
      read(paragraph('a0000009', 'Gone'), paragraph('a0000001', 'One')),
      doc,
    );
    const [after] = compareVersions(
      read(paragraph('a0000001', 'One'), paragraph('a0000009', 'Gone')),
      doc,
    );
    expect(before?.at).toMatchObject({ after: false });
    expect(after?.at).toMatchObject({ after: true });
    expect(before?.at?.from).toBe(after?.at?.from);
  });

  it('DOCE-VERSIONS-1.4 leaves comments and suggestions out', () => {
    const marked: StoredNode = {
      type: 'paragraph',
      attrs: { id: 'a0000001' },
      content: [
        {
          type: 'text',
          text: 'Al',
          marks: [{ type: 'comment', attrs: { thread: 't', state: 'open' } }],
        },
        { type: 'text', text: 'pha' },
        {
          type: 'text',
          text: '!',
          marks: [{ type: 'insertion', attrs: { id: 's1', author: 'w' } }],
        },
      ],
    };
    expect(summary([paragraph('a0000001', 'Alpha')], [marked])).toEqual([]);
  });

  it('DOCE-VERSIONS-1.6 compares with the suggestions accepted when asked', () => {
    const suggested: StoredNode = {
      type: 'paragraph',
      attrs: { id: 'a0000001' },
      content: [
        {
          type: 'text',
          text: 'every',
          marks: [{ type: 'deletion', attrs: { id: 's1', author: 'w' } }],
        },
        {
          type: 'text',
          text: 'each',
          marks: [{ type: 'insertion', attrs: { id: 's1', author: 'w' } }],
        },
      ],
    };
    const older = read(paragraph('a0000001', 'every'));
    expect(compareVersions(older, read(suggested))).toEqual([]);
    const [accepted] = compareVersions(older, read(suggested), { suggestions: 'accepted' });
    expect(accepted).toMatchObject({ kind: 'modification', text: 'each', previousText: 'every' });
  });

  it('DOCE-VERSIONS-1.6 shows a suggestion the older version held and the newer rejected', () => {
    const pending: StoredNode = {
      type: 'paragraph',
      attrs: { id: 'a0000001' },
      content: [
        {
          type: 'text',
          text: 'each ',
          marks: [{ type: 'insertion', attrs: { id: 's1', author: 'w' } }],
        },
        { type: 'text', text: 'word' },
      ],
    };
    const rejected = read(paragraph('a0000001', 'word'));
    // Pending in the older version, the suggestion is no change of the text until accepted.
    expect(compareVersions(read(pending), rejected)).toEqual([]);
    const [shown] = compareVersions(read(pending), rejected, { suggestions: 'accepted' });
    expect(shown).toMatchObject({ kind: 'modification', text: 'word', previousText: 'each word' });
  });

  it('DOCE-VERSIONS-1.6 does not show suggested-deleted text a second time as deleted text', () => {
    const deletion = { type: 'deletion', attrs: { id: 's1', author: 'w' } };
    // Struck text alone: its line keeps a deletion bar, with no deleted text beside the struck.
    const struck = keys(paragraph('a0000001', 'Keep every word'), {
      type: 'paragraph',
      attrs: { id: 'a0000001' },
      content: [
        { type: 'text', text: 'Keep ' },
        { type: 'text', text: 'every ', marks: [deletion] },
        { type: 'text', text: 'word' },
      ],
    });
    expect(struck.filter((key) => key.startsWith('del-'))).toEqual([
      expect.stringMatching(/^del-markup-false-\d+-every $/),
    ]);
    // Struck text replaced by a suggested insertion: the struck word is not repeated either.
    const replaced = keys(paragraph('a0000001', 'every'), {
      type: 'paragraph',
      attrs: { id: 'a0000001' },
      content: [
        { type: 'text', text: 'every', marks: [deletion] },
        {
          type: 'text',
          text: 'each',
          marks: [{ type: 'insertion', attrs: { id: 's1', author: 'w' } }],
        },
      ],
    });
    expect(replaced.filter((key) => key.endsWith('-every'))).toEqual([]);
    // A suggestion that replaces more than the comparison deletes: "one" of "one second" replaced
    // by "two seconds" is not drawn again beside the struck "one second".
    const insertion = { type: 'insertion', attrs: { id: 's2', author: 'w' } };
    const partly = keys(paragraph('a0000001', 'Within one second of it'), {
      type: 'paragraph',
      attrs: { id: 'a0000001' },
      content: [
        { type: 'text', text: 'Within ' },
        {
          type: 'text',
          text: 'one second',
          marks: [{ ...deletion, attrs: { id: 's2', author: 'w' } }],
        },
        { type: 'text', text: 'two seconds', marks: [insertion] },
        { type: 'text', text: ' of it' },
      ],
    });
    expect(partly.filter((key) => key.startsWith('del-') && key.endsWith('-one'))).toEqual([]);
    // Text deleted outright, with no suggestion, still shows as deleted text.
    const plain = keys(
      paragraph('a0000001', 'Keep every word'),
      paragraph('a0000001', 'Keep word'),
    );
    expect(plain).toContainEqual(expect.stringMatching(/^del-markup-true-\d+-every $/));
  });

  it('DOCE-VERSIONS-1.5 compares a changed block word by word', () => {
    expect(diffText('The log keeps every report.', 'The log keeps each report!')).toEqual([
      { kind: 'kept', text: 'The log keeps ' },
      { kind: 'deleted', text: 'every' },
      { kind: 'inserted', text: 'each' },
      { kind: 'kept', text: ' report' },
      { kind: 'deleted', text: '.' },
      { kind: 'inserted', text: '!' },
    ]);
    expect(diffText('continuity', 'Qcontinuity')).toEqual([
      { kind: 'inserted', text: 'Q' },
      { kind: 'kept', text: 'continuity' },
    ]);
    const [change] = compareVersions(
      read(paragraph('a0000001', 'Alpha blue')),
      read(paragraph('a0000001', 'Alpha gamma')),
    );
    expect(change?.segments).toEqual([
      { kind: 'kept', text: 'Alpha ' },
      { kind: 'deleted', text: 'blue' },
      { kind: 'inserted', text: 'gamma' },
    ]);
  });
});

const script = (output: string): StoredNode => ({
  type: 'script',
  attrs: { id: 'e0000001', source: 'return [];' },
  content: [paragraph('e0000002', output)],
});

const bare = (value: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text: value }],
});

const table = (...cells: StoredNode[]): StoredNode => ({
  type: 'table',
  attrs: { id: 'c0000001' },
  content: [{ type: 'tableRow', attrs: { id: 'c0000002' }, content: cells }],
});

const cell = (id: string, value: string, colspan = 1): StoredNode => ({
  type: 'tableCell',
  attrs: { id: `${id}9`, colspan },
  content: [paragraph(id, value)],
});

const facts = (older: StoredNode[], newer: StoredNode[], generated = false) =>
  compareVersions(read(...older), read(...newer), { generated }).map((change) => ({
    kind: change.kind,
    text: change.text,
    structureChanged: change.structureChanged,
    targets: change.targets,
    generated: change.generated,
  }));

const cited = (target: string, label: string): StoredNode => ({
  type: 'paragraph',
  attrs: { id: 'a0000001' },
  content: [
    { type: 'text', text: 'See ' },
    { type: 'text', text: label, marks: [{ type: 'reference', attrs: { target } }] },
  ],
});

const linked = (href: string): StoredNode => ({
  type: 'paragraph',
  attrs: { id: 'a0000001' },
  content: [
    { type: 'text', text: 'See ' },
    { type: 'text', text: 'the site', marks: [{ type: 'link', attrs: { href } }] },
  ],
});

const item = (id: string, value: string): StoredNode => ({
  type: 'listItem',
  attrs: { id: `${id}9` },
  content: [paragraph(id, value)],
});

describe('comparing structure, pairing and targets', () => {
  it('DOCE-VERSIONS-1.7 finds blocks wrapped in, taken out of or moved between containers', () => {
    const plain = [paragraph('a0000001', 'One'), paragraph('a0000002', 'Two')];
    const listed: StoredNode[] = [
      { type: 'bulletList', attrs: { id: 'b0000001' }, content: [item('a0000001', 'One')] },
      paragraph('a0000002', 'Two'),
    ];
    const ordered: StoredNode[] = [
      { type: 'orderedList', attrs: { id: 'b0000001' }, content: [item('a0000001', 'One')] },
      paragraph('a0000002', 'Two'),
    ];
    const quoted: StoredNode[] = [
      paragraph('a0000001', 'One'),
      { type: 'blockquote', attrs: { id: 'b0000002' }, content: [paragraph('a0000002', 'Two')] },
    ];
    const formatting = {
      kind: 'modification',
      structureChanged: true,
      targets: [],
      generated: false,
    };
    expect(facts(plain, listed)).toEqual([{ ...formatting, text: 'One' }]);
    expect(facts(listed, ordered)).toEqual([{ ...formatting, text: 'One' }]);
    expect(facts(quoted, plain)).toEqual([{ ...formatting, text: 'Two' }]);
    const [edited] = compareVersions(
      read(...plain),
      read(...quoted.slice(0, 1), {
        type: 'blockquote',
        attrs: { id: 'b0000002' },
        content: [paragraph('a0000002', 'Two more')],
      }),
    );
    expect(edited).toMatchObject({ kind: 'modification', structureChanged: true });
  });

  it('DOCE-VERSIONS-1.7 finds a table cell merged or split', () => {
    expect(
      facts(
        [table(cell('a0000001', 'Left'), cell('a0000002', 'Right'))],
        [table(cell('a0000001', 'Left', 2))],
      ),
    ).toEqual([
      { kind: 'modification', text: 'Left', structureChanged: true, targets: [], generated: false },
      {
        kind: 'deletion',
        text: 'Right',
        structureChanged: undefined,
        targets: undefined,
        generated: undefined,
      },
    ]);
  });

  it('DOCE-VERSIONS-1.8 pairs blocks without ids by their kind and text only, in order', () => {
    const older = [bare('The pump starts when the tank is low.'), bare('Valves close at night.')];
    const newer = [
      bare('The pump starts when the tank is nearly empty.'),
      bare('Valves close at night.'),
    ];
    expect(summary(older, newer)).toEqual([
      ['insertion', null, 'The pump starts when the tank is nearly empty.'],
      ['deletion', null, 'The pump starts when the tank is low.'],
    ]);
  });

  it('DOCE-VERSIONS-1.8 compares blocks whose ids were made again by their kind and text', () => {
    const older = [
      paragraph('a0000001', 'Alpha'),
      paragraph('a0000002', 'Alpha'),
      paragraph('a0000003', 'Blue'),
      paragraph('a0000004', 'Gamma'),
    ];
    const renewed = [
      paragraph('b0000001', 'Alpha'),
      paragraph('b0000002', 'Alpha'),
      paragraph('b0000003', 'Blue'),
      paragraph('b0000004', 'Gamma'),
    ];
    expect(summary(older, renewed)).toEqual([]);
    // A block with an id whose text changed too is not paired by likeness.
    expect(summary(older, [...renewed.slice(0, 3), paragraph('b0000005', 'Gamma ray')])).toEqual([
      ['insertion', 'b0000005', 'Gamma ray'],
      ['deletion', 'a0000004', 'Gamma'],
    ]);
  });

  it('DOCE-VERSIONS-1.8 reads edits of repeated text in a long document as modifications only', () => {
    const texts = ['Check the level.', 'Open the valve.', 'Check the level.', 'Close the valve.'];
    const long = (edited: (index: number) => boolean) =>
      Array.from({ length: 200 }, (_, index) => {
        const text = texts[index % texts.length] ?? '';
        return paragraph(
          `a${String(index).padStart(7, '0')}`,
          edited(index) ? `${text} edited` : text,
        );
      });
    const older = long(() => false);
    for (const every of [4, 2]) {
      const changes = compareVersions(read(...older), read(...long((i) => i % every === 0)));
      expect(changes.length).toBe(200 / every);
      expect(new Set(changes.map(({ kind }) => kind))).toEqual(new Set(['modification']));
    }
  });

  it('DOCE-VERSIONS-1.9 tells a link or reference whose target changed from formatting', () => {
    expect(facts([linked('https://example.com/a')], [linked('https://example.com/b')])).toEqual([
      {
        kind: 'modification',
        text: 'See the site',
        structureChanged: false,
        targets: ['link'],
        generated: false,
      },
    ]);
    expect(facts([cited('a0000002', 'the heading')], [cited('a0000003', 'the heading')])).toEqual([
      {
        kind: 'modification',
        text: 'See the heading',
        structureChanged: false,
        targets: ['reference'],
        generated: false,
      },
    ]);
  });

  it('DOCE-VERSIONS-1.10 leaves out values the document generates, unless asked', () => {
    const older = [cited('a0000002', 'Section 3')];
    const newer = [cited('a0000002', 'Section 10')];
    expect(facts(older, newer)).toEqual([]);
    expect(facts(older, newer, true)).toEqual([
      {
        kind: 'modification',
        text: 'See Section 10',
        structureChanged: false,
        targets: [],
        generated: true,
      },
    ]);
    expect(facts([script('Generated')], [script('Generated again')])).toEqual([]);
    expect(facts([script('Generated')], [script('Generated again')], true)).toMatchObject([
      { kind: 'modification', generated: true },
    ]);
  });
});

// The words of each deleted text, by what the pages lay out, in drawing order; a deleted
// block's, as when it has nowhere to show between blocks.
const words = (before: StoredNode[], after: StoredNode[]) => {
  const doc = read(...after);
  const changes = compareVersions(read(...before), doc).map(({ shown: _, ...change }) => change);
  return createVersionChangeDecorations(doc, changes, 'markup')
    .find()
    .map((decoration) => ({
      insertedText: specValue(decoration, 'insertedText', isString),
      side: specValue(decoration, 'side', isNumber),
    }))
    .filter((spec) => spec.insertedText !== undefined || spec.side !== undefined)
    .sort((a, b) => (a.side ?? 0) - (b.side ?? 0))
    .map(({ insertedText, side }) => [insertedText ?? 'break', side]);
};

const marks = (before: string, after: string) => {
  const [change] = compareVersions(
    read(paragraph('a0000001', before)),
    read(paragraph('a0000001', after)),
  );
  // Positions from the paragraph's start.
  const start = (change?.parts[0]?.from ?? 0) + 1;
  return change
    ? listChangeLineMarks(change).map(({ kind, from, to }) => [kind, from - start, to - start])
    : [];
};

describe('showing version changes', () => {
  const older = read(paragraph('a0000001', 'Alpha blue'), paragraph('a0000002', 'Gone'));
  const newer = read(paragraph('a0000001', 'Alpha gamma'), paragraph('a0000003', 'Added'));

  it('DOCE-VERSIONS-2.1 marks changed blocks and lines, and in markup the words and blocks they lost', () => {
    const changes = compareVersions(older, newer);
    const markup = createVersionChangeDecorations(newer, changes, 'markup').find();
    // A node or inline decoration's attributes (ProseMirror keeps them on its type).
    const attrsOf = (decorations: typeof markup) =>
      decorations.map((decoration) => decorationAttrsIfAny(decoration));
    expect(attrsOf(markup)).toEqual(
      expect.arrayContaining([
        { 'data-diff-change': 'modification', 'data-diff-lines': 'kept' },
        { 'data-diff-change': 'insertion', 'data-diff-line': 'modification' },
        { 'data-diff-change': 'insertion' },
      ]),
    );
    // The deleted block shows as a block of its own, its neighbour unmarked.
    const deleted = (decoration: (typeof markup)[number]) =>
      specValue(decoration, 'deletedBlock', isProseMirrorNode) !== undefined;
    expect(markup.filter(deleted)).toHaveLength(1);
    expect(attrsOf(markup)).not.toContainEqual({ 'data-diff-deletion': 'after' });
    // In bars, the replaced word is marked for its line's bar, no deleted text shows, and the
    // block after which blocks were deleted is marked.
    const bars = createVersionChangeDecorations(newer, changes, 'bars').find();
    expect(attrsOf(bars)).toContainEqual({ 'data-diff-line': 'modification' });
    expect(attrsOf(bars)).toContainEqual({ 'data-diff-deletion': 'after' });
    expect(bars).toHaveLength(4);
    expect(markup.length).toBeGreaterThan(bars.length);
  });

  it('DOCE-VERSIONS-2.1 marks a changed line by its kind: inserted, deleted or replaced text', () => {
    expect(marks('Alpha', 'Alpha beta')).toEqual([['insertion', 5, 10]]);
    expect(marks('Alpha beta', 'Alpha')).toEqual([['deletion', 5, 5]]);
    expect(marks('Alpha blue', 'Alpha gamma')).toEqual([['modification', 6, 11]]);
  });

  it('DOCE-PAGINATION-11.11 draws deleted text word by word, and deleted blocks on lines of their own', () => {
    expect(
      words([paragraph('a0000001', 'Keep two old words')], [paragraph('a0000001', 'Keep words')]),
    ).toEqual([
      ['two ', -4],
      ['old ', -2],
    ]);
    // Two blocks deleted before a kept one: each text, then a break, before its content.
    expect(
      words(
        [
          paragraph('a0000001', 'First gone'),
          paragraph('a0000002', 'Next'),
          paragraph('a0000003', 'Kept'),
        ],
        [paragraph('a0000003', 'Kept')],
      ),
    ).toEqual([
      ['First ', -10],
      ['gone', -8],
      ['break', -6],
      ['Next', -4],
      ['break', -2],
    ]);
  });

  it('DOCE-VERSIONS-2.2 compares the document after each change, with the older version it reads', () => {
    let previous: typeof older | null = null;
    const plugin = createVersionChanges({ previous: () => previous });
    let state = EditorState.create({ doc: newer, plugins: [plugin] });
    expect(listVersionChanges(state)).toEqual([]);
    previous = older;
    state = state.apply(refreshVersionChanges(state.tr));
    expect(listVersionChanges(state).map((change) => change.kind)).toEqual([
      'modification',
      'insertion',
      'deletion',
    ]);
    state = state.apply(state.tr.insertText('!', state.doc.content.size - 4));
    expect(listVersionChanges(state)).toHaveLength(3);
  });
});

// Element ids in order, as an editor would give them.
function counter() {
  let next = 0;
  return () => (next += 1).toString(16).padStart(8, '0');
}

describe('the template preview compared with its older version', () => {
  it.each([null, 'cover'])(
    'DOCE-TEMPLATES-8.8 shows a change of each kind in scope %s',
    (scope) => {
      const template = { formatVersion: 1 as const, id: 'preview', sections: [{ name: 'cover' }] };
      const shown = assignStoredIds(
        createTemplatePreview(template, undefined, { scope, parts: true }),
        {
          newId: counter(),
        },
      );
      const newer = readDocumentFile(shown, documentSchema).doc;
      const older = readDocumentFile(createPreviousTemplatePreview(shown), documentSchema).doc;
      const kinds = compareWithOlder(readOlderVersion(older), newer).map((change) => change.kind);
      expect([...new Set(kinds)].sort()).toEqual([
        'deletion',
        'formatting',
        'insertion',
        'modification',
      ]);
    },
  );
});

// The same document made of new nodes, sharing none with it.
const copyOf = (doc: Node) => Node.fromJSON(doc.type.schema, doc.toJSON());

// The text positions of a document, in order.
function textPositions(doc: Node): number[] {
  const found: number[] = [];
  doc.descendants((node, pos) => {
    if (node.isText) found.push(pos + 1);
    return true;
  });
  return found;
}

// A newer version of one state: text typed in some places and a stretch deleted, the other
// nodes shared with the older version.
function edited(doc: Node, random: () => number): Node {
  const tr = EditorState.create({ doc }).tr;
  const places = textPositions(doc);
  const pick = () => places[Math.floor(random() * places.length)] ?? 0;
  for (const at of [pick(), pick(), pick()].sort((a, b) => b - a)) tr.insertText('new ', at);
  const from = pick();
  if (from + 2 <= tr.doc.content.size) tr.delete(from, from + 2);
  return tr.doc;
}

describe('versions of one state', () => {
  const fixtures = join(import.meta.dirname, '../../test/fixtures/documents');
  const documents = readdirSync(fixtures)
    .filter((file) => file.endsWith('.json'))
    .map((file) => ({
      file,
      doc: readFixture(parseDocumentFile(readFileSync(join(fixtures, file), 'utf8'), file)),
    }));
  it('DOCE-VERSIONS-2.5 answers no change at once for a version compared with itself', () => {
    for (const { file, doc } of documents) {
      expect(compareVersions(doc, doc), file).toEqual([]);
      expect(compareVersions(doc, copyOf(doc)), file).toEqual([]);
    }
  });

  it('DOCE-VERSIONS-2.5 finds the changes between versions sharing nodes as between copies', () => {
    for (const { file, doc } of documents) {
      const random = seededRandom(file.length);
      for (const suggestions of ['rejected', 'accepted'] as const) {
        const older = readOlderVersion(doc, { suggestions });
        const newer = edited(doc, random);
        expect(compareWithOlder(older, newer), `${file} ${suggestions}`).toEqual(
          compareWithOlder(older, copyOf(newer)),
        );
      }
    }
  });
});
