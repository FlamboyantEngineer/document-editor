import { type Command, EditorState, NodeSelection, TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { expectInstance } from '../../test/narrowing.js';
import {
  BASE_TEMPLATE,
  readDocumentFile,
  type StoredNode,
  type TemplateFile,
} from '../model/index.js';
import {
  insertAbbreviation,
  listDocumentAbbreviations,
  refreshAbbreviations,
  setAbbreviationDisplay,
  unlinkAbbreviation,
} from './abbreviations.js';
import {
  citationKey,
  createReferenceStatus,
  findReferenceStatusAt,
  refreshReferenceStatus,
  resolveCitations,
  updateReference,
} from './reference-status.js';
import {
  canInsertReference,
  createReferences,
  findReferenceAt,
  insertReference,
  listReferences,
  listReferenceTargets,
  removeReference,
} from './references.js';
import { decideSuggestions } from './suggestion-decisions.js';
import { suggestTransaction } from './suggestions.js';

const text = (value: string): StoredNode => ({ type: 'text', text: value });
const heading = (id: string, value: string): StoredNode => ({
  type: 'heading',
  attrs: { id, level: 1 },
  content: [text(value)],
});
const paragraph = (value: string): StoredNode => ({ type: 'paragraph', content: [text(value)] });

const TEMPLATE: TemplateFile = {
  ...BASE_TEMPLATE,
  references: { formats: { 'internal-heading': 'section {{ref.numbering}} {{ref.title}}' } },
};

function stateOf(...content: StoredNode[]) {
  const doc = readDocumentFile(
    { formatVersion: 1, sections: [{ name: null, content }] },
    documentSchema,
  ).doc;
  return EditorState.create({ doc, plugins: [createReferences({ template: () => TEMPLATE })] });
}

function at(state: EditorState, value: string, length = 0) {
  let found = -1;
  state.doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(value)) {
      found = pos + (node.text.indexOf(value) ?? 0);
    }
    return found < 0;
  });
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, found, found + length)));
}

function run(state: EditorState, command: Command): EditorState {
  let next = state;
  expect(command(state, (tr) => (next = next.applyTransaction(tr).state))).toBe(true);
  return next;
}

const referenceTexts = (state: EditorState) =>
  listReferences(state.doc).map((each) => {
    const broken: unknown = each.mark.attrs.broken;
    return { text: state.doc.textBetween(each.from, each.to), broken };
  });

describe('references', () => {
  it('DOCE-REFERENCES-1.3 follows a suggested change of a target only once it is accepted', () => {
    let state = stateOf(heading('h0000001', 'Scope'), paragraph('See .'));
    const [scope] = listReferenceTargets(state.doc, TEMPLATE);
    if (!scope) throw new Error('The document has a heading');
    state = run(
      at(state, '.'),
      insertReference({ kind: 'internal', target: scope, text: 'section 1. Scope' }),
    );
    const typed = at(state, 'cope');
    const suggested = suggestTransaction(typed.tr.insertText('S'), typed, { author: 'ada' });
    if (!suggested) throw new Error('Typing is suggested');
    state = typed.applyTransaction(suggested).state;
    expect(referenceTexts(state)).toEqual([{ text: 'section 1. Scope', broken: false }]);
    const accept = state.tr;
    expect(decideSuggestions(accept, 'accept')).not.toBeNull();
    state = state.applyTransaction(accept).state;
    expect(referenceTexts(state)).toEqual([{ text: 'section 1. SScope', broken: false }]);
  });

  it('DOCE-REFERENCES-1.3 follows no change while its host says the writer does not edit directly', () => {
    let state = stateOf(heading('h0000001', 'Scope'), paragraph('See section 9. Old.'));
    const reference = documentSchema.marks.reference;
    if (!reference) throw new Error('The schema has references');
    const from = at(state, 'section').selection.from;
    const mark = reference.create({ refType: 'internal-heading', targetId: 'h0000001' });
    state = EditorState.create({
      doc: state.tr.addMark(from, from + 'section 9. Old'.length, mark).doc,
      plugins: [createReferences({ template: () => TEMPLATE, enabled: () => false })],
    });
    state = state.apply(at(state, 'cope').tr.insertText('S'));
    expect(referenceTexts(state)).toEqual([{ text: 'section 9. Old', broken: false }]);
  });

  it('DOCE-REFERENCES-1.1 lists the targets with their numbers and labels', () => {
    const state = stateOf(heading('h0000001', 'Scope'), heading('h0000002', 'Power'));
    expect(
      listReferenceTargets(state.doc, TEMPLATE).map(({ id, kind, label }) => [id, kind, label]),
    ).toEqual([
      ['h0000001', 'heading', '1. Scope'],
      ['h0000002', 'heading', '2. Power'],
    ]);
  });

  it('DOCE-REFERENCES-1.2 DOCE-REFERENCES-1.6 inserts a reference as the template formats it, where one may go', () => {
    let state = stateOf(
      heading('h0000001', 'Scope'),
      heading('h0000002', 'Power'),
      paragraph('See .'),
    );
    const [, power] = listReferenceTargets(state.doc, TEMPLATE);
    if (!power) throw new Error('The document has two headings');
    state = at(state, '.');
    state = run(
      state,
      insertReference({ kind: 'internal', target: power, text: 'section 2. Power' }),
    );
    expect(referenceTexts(state)).toEqual([{ text: 'section 2. Power', broken: false }]);
    expect(findReferenceAt(at(state, '2. Power', 2))?.mark.attrs.targetId).toBe('h0000002');
    expect(canInsertReference(at(state, 'See'))).toBe(true);
    // DOCE-REFERENCES-1.6: a heading takes none.
    expect(canInsertReference(at(state, 'Scope'))).toBe(false);
    const code = stateOf({ type: 'codeBlock', content: [text('x = 1')] });
    expect(canInsertReference(at(code, 'x'))).toBe(false);
  });

  it('DOCE-REFERENCES-1.6 takes a reference off text moved into a heading, and leaves one already there', () => {
    let state = stateOf(heading('h0000001', 'Scope'), paragraph('See .'));
    const [scope] = listReferenceTargets(state.doc, TEMPLATE);
    if (!scope) throw new Error('The document has a heading');
    state = run(at(state, '.'), insertReference({ kind: 'internal', target: scope, text: 'x' }));
    const headingType = documentSchema.nodes.heading;
    const reference = documentSchema.marks.reference;
    if (!headingType || !reference) throw new Error('The schema has them');
    const from = at(state, 'See').selection.from;
    const inHeading = state.apply(state.tr.setBlockType(from, from, headingType, { level: 2 }));
    expect(listReferences(inHeading.doc)).toHaveLength(0);
    expect(inHeading.doc.textBetween(0, inHeading.doc.content.size)).toContain('section 1. Scope');
    // A reference a host wrote in a heading stays when the heading is split, and may be changed.
    const mark = reference.create({
      refType: 'internal-heading',
      targetId: 'h0000001',
    });
    let hosted = stateOf(heading('h0000002', 'Power and more'));
    hosted = hosted.apply(
      hosted.tr.addMark(
        at(hosted, 'Power').selection.from,
        at(hosted, 'Power').selection.from + 5,
        mark,
      ),
    );
    expect(canInsertReference(at(hosted, 'ower'))).toBe(true);
    expect(canInsertReference(at(hosted, 'more'))).toBe(false);
    const split = hosted.apply(hosted.tr.split(at(hosted, 'more').selection.from));
    expect(listReferences(split.doc)).toHaveLength(1);
  });

  it('DOCE-REFERENCES-1.3 follows its target, and is marked broken when the target is gone', () => {
    let state = stateOf(
      heading('h0000001', 'Scope'),
      heading('h0000002', 'Power'),
      paragraph('See .'),
    );
    const [, power] = listReferenceTargets(state.doc, TEMPLATE);
    if (!power) throw new Error('The document has two headings');
    state = run(at(state, '.'), insertReference({ kind: 'internal', target: power, text: 'x' }));
    // The plugin brings the text in line at once.
    state = state.apply(
      state.tr.insertText('Supply ', (listReferenceTargets(state.doc, TEMPLATE)[1]?.pos ?? 0) + 1),
    );
    expect(referenceTexts(state)).toEqual([{ text: 'section 2. Supply Power', broken: false }]);
    const target = listReferenceTargets(state.doc, TEMPLATE)[1];
    if (!target) throw new Error('The heading is there');
    const node = state.doc.nodeAt(target.pos);
    state = state.apply(state.tr.delete(target.pos, target.pos + (node?.nodeSize ?? 0)));
    expect(referenceTexts(state)).toEqual([{ text: 'section 2. Supply Power', broken: true }]);
  });

  it('DOCE-REFERENCES-1.4 removes a reference, keeping its text', () => {
    let state = stateOf(heading('h0000001', 'Scope'), paragraph('See .'));
    const [scope] = listReferenceTargets(state.doc, TEMPLATE);
    if (!scope) throw new Error('The document has a heading');
    state = run(at(state, '.'), insertReference({ kind: 'internal', target: scope, text: 'x' }));
    state = run(at(state, '1.', 1), removeReference);
    expect(listReferences(state.doc)).toHaveLength(0);
    expect(state.doc.textBetween(0, state.doc.content.size)).toContain('section 1. Scope');
  });
});

const selected = (state: EditorState) => expectInstance(state.selection, NodeSelection).node;

describe('abbreviations', () => {
  const entry = { id: 'g1', abbreviation: 'GSE', expansion: 'Ground support equipment' };

  it('DOCE-REFERENCES-2.1 inserts an abbreviation, switches its form and turns it into text', () => {
    let state = run(at(stateOf(paragraph('Use the  here.')), ' here'), insertAbbreviation(entry));
    // The caret is right after it, so typing goes on after the abbreviation.
    const { $from, empty } = state.selection;
    expect(empty).toBe(true);
    expect($from.nodeBefore?.attrs).toMatchObject({ entryId: 'g1', display: 'full', abbr: 'GSE' });
    const typed = state.apply(state.tr.insertText('s'));
    expect(typed.doc.resolve($from.pos).nodeBefore?.type.name).toBe('abbreviation_reference');
    expect(typed.doc.resolve($from.pos).nodeAfter?.text).toMatch(/^s here/);
    state = state.apply(
      state.tr.setSelection(
        NodeSelection.create(state.doc, $from.pos - ($from.nodeBefore?.nodeSize ?? 0)),
      ),
    );
    state = run(state, setAbbreviationDisplay());
    expect(selected(state).attrs.display).toBe('short');
    state = run(state, unlinkAbbreviation);
    expect(state.doc.textBetween(0, state.doc.content.size)).toContain('Use the GSE here.');
  });

  it('DOCE-REFERENCES-2.2 refreshes the abbreviations from the glossary', () => {
    let state = run(at(stateOf(paragraph('Use the  here.')), ' here'), insertAbbreviation(entry));
    state = run(state, refreshAbbreviations([{ ...entry, expansion: 'Ground service equipment' }]));
    expect(listDocumentAbbreviations(state.doc)).toEqual([
      { id: 'g1', abbreviation: 'GSE', expansion: 'Ground service equipment' },
    ]);
    expect(refreshAbbreviations([{ ...entry, expansion: 'Ground service equipment' }])(state)).toBe(
      false,
    );
  });
});

const baseline = (revisionLabel: string) => ({
  version: 1 as const,
  documentId: 'pwr-100',
  numbering: 'PWR-100',
  title: 'Power interface',
  revision: null,
  revisionLabel,
  target: null,
  defaultLabel: `PWR-100 ${revisionLabel}`,
});

describe('external references', () => {
  it('DOCE-REFERENCES-1.5 marks a citation unavailable or updated, and takes its update', () => {
    const doc = readDocumentFile(
      { formatVersion: 1, sections: [{ name: null, content: [paragraph('See .')] }] },
      documentSchema,
    ).doc;
    const source = { search: () => Promise.resolve({ ok: true as const, value: [] }) };
    let state = EditorState.create({ doc, plugins: [createReferenceStatus({ source })] });
    state = at(state, '.');
    state = run(
      state,
      insertReference({
        kind: 'external',
        refType: 'external-document',
        baseline: baseline('A'),
        text: 'PWR-100 A',
        includeRevision: true,
      }),
    );
    state = at(state, 'PWR-100', 3);
    const key = citationKey({ documentId: 'pwr-100', targetId: null });
    state = run(state, resolveCitations(new Map([[key, baseline('B')]])));
    expect(findReferenceStatusAt(state)).toBe('update');
    // The update reads as the template formats the citation now.
    const revised: TemplateFile = {
      ...BASE_TEMPLATE,
      references: { formats: { 'external-document': '{{doc.numbering}} {{ref.revision}}' } },
    };
    state = run(state, updateReference(revised));
    expect(state.doc.textBetween(0, state.doc.content.size)).toContain('See PWR-100 B.');
    expect(findReferenceStatusAt(at(state, 'PWR-100', 3))).toBe('current');
    state = run(state, resolveCitations(new Map([[key, null]])));
    expect(findReferenceStatusAt(at(state, 'PWR-100', 3))).toBe('unavailable');
    expect(updateReference(revised)(at(state, 'PWR-100', 3))).toBe(false);
  });

  it('DOCE-REFERENCES-1.9 marks a citation out of reach, asks again, and moves to a new target', () => {
    const target = {
      id: 't1',
      kind: 'heading',
      stable: true,
      numbering: '2',
      title: 'Bus',
      label: '2 Bus',
    };
    const doc = readDocumentFile(
      { formatVersion: 1, sections: [{ name: null, content: [paragraph('See .')] }] },
      documentSchema,
    ).doc;
    const source = { search: () => Promise.resolve({ ok: true as const, value: [] }) };
    let state = EditorState.create({ doc, plugins: [createReferenceStatus({ source })] });
    const cited = { ...baseline('A'), target };
    state = run(
      at(state, '.'),
      insertReference({
        kind: 'external',
        refType: 'external-document',
        baseline: cited,
        text: 'Bus',
      }),
    );
    state = at(state, 'Bus', 2);
    const key = citationKey({ documentId: 'pwr-100', targetId: 't1' });
    state = run(state, resolveCitations(new Map([[key, 'no-access']])));
    expect(findReferenceStatusAt(state)).toBe('no-access');
    expect(updateReference(TEMPLATE)(state)).toBe(false);
    // The host asks again: the reference keeps its status until it answers.
    state = run(state, refreshReferenceStatus);
    expect(findReferenceStatusAt(state)).toBe('no-access');
    const moved = { ...baseline('B'), target: { ...target, id: 't2', title: 'Power bus' } };
    state = run(state, resolveCitations(new Map([[key, moved]])));
    expect(findReferenceStatusAt(state)).toBe('update');
    state = run(state, updateReference(TEMPLATE));
    expect(findReferenceAt(at(state, 'PWR-100', 2))?.mark.attrs.targetId).toBe('t2');
  });

  it('DOCE-REFERENCES-1.5 moves the marks while typing, and marks a citation pasted as text', () => {
    const doc = readDocumentFile(
      { formatVersion: 1, sections: [{ name: null, content: [paragraph('See . And .')] }] },
      documentSchema,
    ).doc;
    const source = { search: () => Promise.resolve({ ok: true as const, value: [] }) };
    const plugin = createReferenceStatus({ source });
    let state = EditorState.create({ doc, plugins: [plugin] });
    state = run(
      at(state, '.'),
      insertReference({
        kind: 'external',
        refType: 'external-document',
        baseline: baseline('A'),
        text: 'PWR-100 A',
      }),
    );
    const key = citationKey({ documentId: 'pwr-100', targetId: null });
    state = run(state, resolveCitations(new Map([[key, baseline('B')]])));
    const marked = (current: EditorState) =>
      (plugin.getState(current)?.decorations.find() ?? []).map(({ from, to }) =>
        current.doc.textBetween(from, to),
      );
    expect(marked(state)).toEqual(['PWR-100 A']);
    // Typing before the reference moves its mark.
    const see = at(state, 'See').selection.from;
    state = state.apply(state.tr.insertText('Please s', see, see + 1));
    expect(marked(state)).toEqual(['PWR-100 A']);
    // Text carrying the citation, pasted after And, is marked too.
    const reference = findReferenceAt(at(state, 'PWR-100', 3));
    if (!reference) throw new Error('No reference');
    const cited = state.doc.slice(reference.from, reference.to).content;
    state = state.apply(state.tr.insert(at(state, 'And').selection.from + 'And '.length, cited));
    expect(marked(state)).toEqual(['PWR-100 A', 'PWR-100 A']);
  });
});
