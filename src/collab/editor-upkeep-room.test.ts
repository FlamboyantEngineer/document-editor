import { toggleMark } from 'prosemirror-commands';
import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { AllSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { actionsAt } from '../../test/command-sweep.js';
import { documentSchema } from '../../test/document-markup.js';
import {
  type GuardedWriter,
  guardedWritersOn,
  textAt,
  type WriterRights,
} from '../../test/guarded-writers.js';
import { expectPresent } from '../../test/narrowing.js';
import { readRegressionDocument, readRegressionTemplate } from '../../test/stored-fixtures.js';
import { getReferencesLeft, listReferences, refreshReferences } from '../engine/references.js';

// Writers whose editors are built as the document editor builds them, the references' upkeep a
// host installs among their plugins, in rooms seeded from the regression documents.

const SUGGEST_ONLY: WriterRights = {
  edit: false,
  suggest: true,
  comment: true,
  decide: false,
  suggesting: true,
};
const COMMENT_ONLY: WriterRights = { edit: false, suggest: false, comment: true, decide: false };
const EDITOR: WriterRights = { edit: true, suggest: true, comment: true, decide: true };
const SUGGESTING_EDITOR: WriterRights = { ...EDITOR, suggesting: true };
const UNDECIDING: WriterRights = { ...EDITOR, decide: false };

const crossReferences = () => readRegressionDocument('cross-references');
const template = () => readRegressionTemplate('regression-base');

// The text of the first reference to a heading, and the heading's own text.
function citedHeading(writer: GuardedWriter) {
  const { doc } = writer.state;
  const reference = listReferences(doc).find((each) =>
    String(each.mark.attrs.refType).endsWith('heading'),
  );
  if (!reference) throw new Error('No reference to a heading.');
  const id = String(reference.mark.attrs.targetId);
  let heading = -1;
  doc.descendants((node, pos) => {
    if (heading < 0 && node.attrs.dataId === id) heading = pos;
    return heading < 0;
  });
  return { text: doc.textBetween(reference.from, reference.to), heading };
}

describe('the references’ upkeep in a room', () => {
  it('DOCE-REFERENCES-1.3 keeps a reference as it reads while a writer who may only suggest edits its target', () => {
    const room = guardedWritersOn(
      crossReferences(),
      { lin: SUGGEST_ONLY, ada: EDITOR },
      { template: template() },
    );
    room.sync();
    const { lin } = room.writers;
    const before = citedHeading(lin);
    lin.select(before.heading + 4);
    lin.type('Q');
    room.sync();
    expect(room.refused).toEqual([]);
    expect(citedHeading(lin).text).toBe(before.text);
  });
});

// What another writer suggests over the first reference of a document.
const SUGGESTED: readonly [string, (writer: GuardedWriter, from: number, to: number) => void][] = [
  [
    'a deletion across its start',
    (writer, from) => {
      writer.select(from - 2, from + 3);
      writer.key('Delete');
    },
  ],
  [
    'bold on two of its letters',
    (writer, from) => {
      writer.select(from + 2, from + 4);
      writer.run(toggleMark(expectPresent(documentSchema.marks.strong)));
    },
  ],
  [
    'typing inside it',
    (writer, from) => {
      writer.select(from + 2);
      writer.type('zz');
    },
  ],
  [
    'a split inside it',
    (writer, from) => {
      writer.select(from + 3);
      writer.key('Enter');
    },
  ],
];

// The first reference of a writer's document, as its text and marks.
function firstReference(writer: GuardedWriter) {
  const { doc } = writer.state;
  const [first] = listReferences(doc);
  if (!first) throw new Error('No reference.');
  return doc.slice(first.from, first.to).content;
}

const UPDATES = [
  { kind: 'an editor', rights: EDITOR },
  { kind: 'a writer who may edit but not decide', rights: UNDECIDING },
].flatMap(({ kind, rights }) =>
  SUGGESTED.map(([what, suggest]) => ({ kind, what, rights, suggest })),
);

describe('Update references over another writer’s pending suggestion', () => {
  it.each(UPDATES)(
    'DOCE-REFERENCES-1.8 DOCE-EDITOR-4.17 by $kind leaves a reference holding $what as it reads',
    ({ rights, suggest }) => {
      const room = guardedWritersOn(
        crossReferences(),
        { lin: rights, ada: SUGGESTING_EDITOR },
        { template: template() },
      );
      room.sync();
      const { lin, ada } = room.writers;
      const [first] = listReferences(ada.state.doc);
      if (!first) throw new Error('No reference.');
      suggest(ada, first.from, first.to);
      room.sync();
      const before = firstReference(lin);
      lin.run(refreshReferences(template()));
      room.sync();
      expect(room.refused).toEqual([]);
      expect(firstReference(lin).eq(before)).toBe(true);
      expect(getReferencesLeft(lin.state)?.count).toBeGreaterThan(0);
    },
  );
});

describe('a room seeded from a stored document', () => {
  it.each([
    ['who may only suggest', SUGGEST_ONLY],
    ['who may only comment', COMMENT_ONLY],
  ])(
    'DOCE-COLLAB-6.2 keeps a writer %s who mounts first in the room, its page regions seeded or not',
    (_kind, rights) => {
      for (const seedRegions of [true, false]) {
        const room = guardedWritersOn(
          crossReferences(),
          { first: rights, ada: EDITOR },
          { template: template(), seedRegions },
        );
        room.sync();
        expect(room.refused, `regions seeded: ${String(seedRegions)}`).toEqual([]);
      }
    },
  );

  it('DOCE-COLLAB-6.2 holds the page headers and footers a seed with the template writes', () => {
    const room = guardedWritersOn(
      crossReferences(),
      { lin: SUGGEST_ONLY, ada: EDITOR },
      { template: template() },
    );
    room.sync();
    const { lin } = room.writers;
    lin.select(textAt(lin.state.doc, 'See ') + 2);
    lin.type('x');
    room.sync();
    expect(room.refused).toEqual([]);
    expect(room.room()?.eq(room.writers.ada.state.doc)).toBe(true);
  });

  it('DOCE-SECTIONS-1.2 keeps the page headers and footers through a heading over everything a writer who may only suggest makes', () => {
    const room = guardedWritersOn(
      readRegressionDocument('template-blocks-and-variables'),
      { lin: SUGGEST_ONLY, ada: EDITOR },
      { template: template() },
    );
    room.sync();
    const { lin } = room.writers;
    const footers = () => footersOf(room.room());
    const before = footers();
    lin.raw(lin.state.tr.setSelection(new AllSelection(lin.state.doc)));
    const heading = actionsAt(lin, { suggesting: true, decides: false, withKeys: true }, () => {});
    expectPresent(heading.find((action) => action.id === 'Mod-Shift-1')).run();
    room.sync();
    expect(room.refused).toEqual([]);
    expect(before.length).toBeGreaterThan(0);
    expect(footers()).toEqual(before);
  });
});

// The page footers of a document as their text, in order.
function footersOf(doc: ProseMirrorNode | null | undefined): string[] {
  const found: string[] = [];
  doc?.descendants((node) => {
    if (node.type.name === 'page_footer')
      found.push(`${node.firstChild?.type.name}: ${node.textContent}`);
    return node.type.name !== 'page_footer';
  });
  return found;
}
