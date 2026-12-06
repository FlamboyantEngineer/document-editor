import { history, undo } from 'prosemirror-history';
import type { Node } from 'prosemirror-model';
import { EditorState, TextSelection, type Transaction } from 'prosemirror-state';
import { AddMarkStep, Transform } from 'prosemirror-transform';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { positionOf, textOf } from '../../test/projection-fixtures.js';
import {
  type ContainerMeasurement,
  createLayoutRules,
  FRAGMENT_RULES,
  hasSameStructure,
  joinDocumentPages,
  type LayoutBlock,
  layoutPages,
  projectDocument,
  repaginate,
  type TextMeasurement,
} from '../model/index.js';
import { splitTableFigureWith } from '../model/pagination/table-split.js';
import { type Fields, isString } from '../utils/value-guards.js';
import { footnoteCopies } from './footnote-positions.js';
import { routeDomChange } from './projection-input.js';
import { createProjectionMap, type ProjectionMap } from './projection-map.js';
import { mirrorChange } from './projection-mirror.js';
import { canonicalSelection, nearAfter, projectionSelection } from './selection-mirror.js';

type Attrs = Fields;

function random(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
  return {
    next,
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    pick: <T>(values: readonly T[]): T => {
      const index = Math.floor(next() * values.length);
      for (const [at, value] of values.entries()) if (at === index) return value;
      throw new Error('nothing to pick');
    },
  };
}
type Random = ReturnType<typeof random>;

const WORDS = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu'.split(' ');
const LINE = 10;
const CHARS_PER_LINE = 12;

function create(name: string, attrs: Attrs | null, content?: Node[] | string): Node {
  const type = documentSchema.nodes[name];
  if (!type) throw new Error(name);
  const children = isString(content) ? [documentSchema.text(content)] : content;
  return type.create(attrs, children);
}

const words = (rng: Random, count: number) =>
  Array.from({ length: count }, () => rng.pick(WORDS)).join(' ');

// Text laid out twelve characters to a line, ten pixels a line.
const textMeasurement = (offset = 0): TextMeasurement => ({
  kind: 'text',
  offset,
  measure: (from, to) => {
    const lines = Math.max(1, Math.ceil((to - from) / CHARS_PER_LINE));
    return { height: lines * LINE, lines };
  },
});

interface Generated {
  readonly whole: Node;
  readonly blocks: LayoutBlock[];
}

// A whole document of paragraphs, some citing footnotes, and tables with a header row, measured.
function generate(rng: Random): Generated {
  const blocks: LayoutBlock[] = [];
  const entries: Node[] = [];
  const count = rng.int(4, 14);
  for (let index = 0; index < count; index += 1) {
    const id = `b${String(index)}`;
    if (rng.next() < 0.25) {
      const rows = rng.int(3, 12);
      const cell = (type: string, text: string) =>
        create(type, null, [create('paragraph', null, text)]);
      const row = (type: string, prefix: string) =>
        create('table_row', null, [cell(type, `${prefix} one`), cell(type, `${prefix} two`)]);
      const table = create('table', { dataId: id }, [
        row('table_header', 'Head'),
        ...Array.from({ length: rows }, (_, at) => row('table_cell', `R${String(at)}`)),
      ]);
      const caption = create('table_caption', { dataId: `c${String(index)}` }, `Cap ${id}`);
      const node = create('table_figure', null, [caption, table]);
      const measurement: ContainerMeasurement = {
        kind: 'container',
        children: Array.from({ length: rows + 1 }, (_, at) => ({
          top: at * 20,
          bottom: at * 20 + 20,
        })),
      };
      blocks.push({ node, height: (rows + 1) * 20, marginTop: 4, marginBottom: 4, measurement });
      continue;
    }
    const text = words(rng, rng.int(3, 40));
    const content: Node[] = [documentSchema.text(text)];
    if (rng.next() < 0.3) {
      const footnoteId = `n${String(index)}`;
      content.push(
        create('footnote_reference', { footnoteId }),
        documentSchema.text(` ${words(rng, rng.int(1, 6))}`),
      );
      entries.push(create('footnote_entry', { footnoteId }, `Note ${words(rng, rng.int(1, 5))}`));
    }
    const node = create('paragraph', { dataId: id }, content);
    const lines = Math.max(1, Math.ceil(node.textContent.length / CHARS_PER_LINE));
    blocks.push({
      node,
      height: lines * LINE,
      marginTop: 4,
      marginBottom: 4,
      measurement: textMeasurement(),
    });
  }
  const page = create('page', null, [
    create('page_header', null),
    create(
      'page_content',
      null,
      blocks.map((block) => block.node),
    ),
    create('page_footnotes', null, entries),
    create('page_footer', null),
  ]);
  const whole = create('doc', null, [create('page_section', { sectionName: 'Body' }, [page])]);
  return { whole, blocks };
}

function project(rng: Random, { whole, blocks }: Generated): Node {
  const pages = layoutPages(blocks, { pageHeight: rng.int(50, 140), rules: createLayoutRules() });
  return projectDocument(whole, [pages.map((page) => page.map((block) => block.node))]);
}

// Every position just before a character of text, in document order.
function textPositions(doc: Node): number[] {
  const positions: number[] = [];
  doc.descendants((node, pos) => {
    if (!node.isText) return true;
    for (let at = 0; at < (node.text?.length ?? 0); at += 1) positions.push(pos + at);
    return false;
  });
  return positions;
}

const charAt = (doc: Node, pos: number) => doc.textBetween(pos, pos + 1);

// Every character on one side maps onto the same character on the other, both ways.
function expectExact(map: ProjectionMap, projection: Node, canonical: Node) {
  for (const pos of textPositions(projection)) {
    const mapped = map.toCanonical(pos);
    expect(mapped, `projection ${String(pos)}`).not.toBeNull();
    expect(charAt(canonical, mapped ?? -1)).toBe(charAt(projection, pos));
  }
  for (const pos of textPositions(canonical)) {
    const mapped = map.toProjection(pos);
    expect(mapped, `canonical ${String(pos)}`).not.toBeNull();
    expect(charAt(projection, mapped ?? -1)).toBe(charAt(canonical, pos));
  }
}

// A generated edit on the canonical document: insert words, delete a run inside one textblock,
// which may cross a page break, or bold a run.
function canonicalEdit(rng: Random, canonical: Node): Transform | null {
  const positions = textPositions(canonical);
  if (!positions.length) return null;
  const pos = rng.pick(positions);
  const $pos = canonical.resolve(pos);
  const end = Math.min($pos.end(), pos + rng.int(1, 30));
  const tr = new Transform(canonical);
  const kind = rng.next();
  if (kind < 0.5) tr.insert(pos, documentSchema.text(`${rng.pick(WORDS)} `));
  else if (kind < 0.8) tr.delete(pos, end);
  else {
    const bold = documentSchema.marks.strong;
    if (!bold) throw new Error('The document schema needs a bold mark');
    tr.addMark(pos, end, bold.create());
  }
  return tr;
}

interface Pair {
  map: ProjectionMap;
  projection: Node;
  canonical: Node;
}

// Applies a canonical edit and mirrors each of its steps onto the projection.
function mirrorCanonical(pair: Pair, tr: Transform): boolean {
  let { map, projection, canonical } = pair;
  for (const step of tr.steps) {
    const applied = step.apply(canonical);
    if (!applied.doc) return false;
    const mirrored = map.mirror(step, applied.doc);
    if (!mirrored) return false;
    canonical = applied.doc;
    ({ projection, map } = mirrored);
  }
  Object.assign(pair, { map, projection, canonical });
  return true;
}

// Typing on the projection: the step goes to the canonical document, and that step is mirrored back,
// as the projection's dispatch refuses its own edits.
function routeProjectionInput(rng: Random, pair: Pair): boolean {
  const positions = textPositions(pair.projection);
  if (!positions.length) return true;
  const typed = new Transform(pair.projection).insert(
    rng.pick(positions),
    documentSchema.text(rng.pick(WORDS)),
  );
  const step = typed.steps[0];
  const routed = step ? pair.map.mapStep(step, 'toCanonical') : null;
  if (!routed) return false;
  return mirrorCanonical(pair, new Transform(pair.canonical).step(routed));
}

function repeatedNote(blocks = [['First'], ['Second']]) {
  const entries = create('page_footnotes', null, [
    create('footnote_entry', { footnoteId: 'note' }, 'One two three.'),
  ]);
  const pages = blocks.map((body) =>
    create('page', null, [
      create('page_header', null),
      create(
        'page_content',
        null,
        body.map((text) => create('paragraph', null, text)),
      ),
      entries,
      create('page_footer', null),
    ]),
  );
  return create('doc', null, [create('page_section', null, pages)]);
}

function secondNote(doc: Node) {
  const copy = footnoteCopies(doc, 'note')[1];
  if (!copy) throw new Error('The second note is missing');
  return copy;
}

function repeatedHeaderPages(
  repeat = true,
  authoredHeader = !repeat,
  tableId: string | null = 'table',
) {
  const row = (type: string, text: string) =>
    create('table_row', null, [create(type, null, [create('paragraph', null, text)])]);
  const header = row('table_header', 'Header');
  const rows = [
    header,
    row('table_cell', 'First body row'),
    ...(authoredHeader ? [row('table_header', 'Header')] : []),
    row('table_cell', 'Second body row'),
  ];
  const table = create('table_figure', null, [
    create('table_caption', null),
    create('table', { dataId: tableId }, rows),
  ]);
  const split = splitTableFigureWith(repeat)(
    {
      node: table,
      height: 10 * rows.length,
      marginTop: 0,
      marginBottom: 0,
      measurement: {
        kind: 'container',
        children: rows.map((_, index) => ({ top: index * 10, bottom: (index + 1) * 10 })),
      },
    },
    20,
  );
  const tail = split?.tail[0];
  if (!split || !tail) throw new Error('Expected a split table.');
  const first = split.head.node;
  const second = tail.node;
  const intro = create('paragraph', null, 'Introduction');
  const page = (blocks: Node[]) =>
    create('page', null, [
      create('page_header', null),
      create('page_content', null, blocks),
      create('page_footnotes', null),
      create('page_footer', null),
    ]);
  const doc = (pages: Node[][]) =>
    create('doc', null, [create('page_section', null, pages.map(page))]);
  return {
    separate: doc([[intro], [first], [second]]),
    combined: doc([[intro, first], [second]]),
  };
}

function secondHeader(doc: Node, text: string): number {
  const starts: number[] = [];
  doc.descendants((node, pos) => {
    if (node.isText && node.text === text) starts.push(pos);
  });
  const second = starts[1];
  if (second === undefined) throw new Error('The repeated header is missing.');
  return second;
}

// The property tests walk every character of generated documents after each edit: under a second
// each here, but several times slower on CI's runners beside the other test files, so they get 30 s.
describe('projection map', { timeout: 30_000 }, () => {
  it.each([
    ['add', true],
    ['remove', true],
    ['add', false],
    ['remove', false],
  ] as const)(
    'DOCE-PAGINATION-7.9 mirrors a mark %s across a page break (same paragraph %s) without changing other regions',
    (action, split) => {
      const bold = documentSchema.marks.strong?.create();
      if (!bold) throw new Error('The document schema needs a bold mark');
      const marked = (text: string) => documentSchema.text(text, action === 'remove' ? [bold] : []);
      const region = (name: string) =>
        create(name, null, [create('paragraph', null, [marked(name)])]);
      const pages = ['ABCD', 'EFGH'].map((text, index) =>
        create('page', null, [
          region('page_header'),
          create('page_content', null, [
            create('paragraph', split ? { dataId: 'split', splitPartIndex: index } : null, [
              marked(text),
            ]),
          ]),
          create('page_footnotes', null, [
            create('footnote_entry', { footnoteId: String(index) }, [marked('Note')]),
          ]),
          region('page_footer'),
        ]),
      );
      const doc = create('doc', null, [create('page_section', null, pages)]);
      const map = createProjectionMap(doc);
      const change = new Transform(map.canonical);
      const from = positionOf(map.canonical, 'C');
      const to = positionOf(map.canonical, 'G');
      if (action === 'remove') change.removeMark(from, to, bold);
      else if (split) change.addMark(from, to, bold);
      else change.step(new AddMarkStep(from, to, bold));
      const step = change.steps[0];
      if (!step) throw new Error('The canonical mark should change');
      const result = map.mirror(step, change.doc);
      if (!result) throw new Error('The mark should mirror');
      result.projection.child(0).forEach((page, _offset, index) => {
        for (const region of [0, 2, 3])
          expect(page.child(region).eq(doc.child(0).child(index).child(region))).toBe(true);
      });
      expect(joinDocumentPages(result.projection).doc.eq(change.doc)).toBe(true);
    },
  );

  it('DOCE-PAGINATION-7.9 undoes a multi-paragraph formatting step with a split first paragraph', () => {
    const bold = documentSchema.marks.strong?.create();
    if (!bold) throw new Error('No strong mark');
    const marked = (text: string) => documentSchema.text(text, [bold]);
    const pages = ['ABC', 'DEF'].map((text, index) => {
      const part = create('paragraph', { dataId: 'split', splitPartIndex: index }, [marked(text)]);
      const end = create('paragraph', null, [marked('GHI')]);
      return create('page', null, [
        create('page_header', null, [create('paragraph', null, 'Header')]),
        create('page_content', null, index ? [part, end] : [part]),
        create('page_footnotes', null),
        create('page_footer', null, [create('paragraph', null, 'Footer')]),
      ]);
    });
    const doc = create('doc', null, [create('page_section', null, pages)]);
    const map = createProjectionMap(doc);
    const from = positionOf(map.canonical, 'B');
    const to = positionOf(map.canonical, 'GHI') + 2;
    const change = new Transform(map.canonical).removeMark(from, to, bold);
    const step = change.steps[0];
    if (!step) throw new Error('No formatting step');
    const mirrored = map.mirror(step, change.doc);
    if (!mirrored) throw new Error('Formatting did not mirror');
    const undone = mirrored.map.mirror(step.invert(map.canonical), map.canonical);
    expect(undone?.projection.eq(doc)).toBe(true);
  });

  it('DOCE-PAGINATION-7.9 keeps the same mapping through marks over every block, and maps exactly', () => {
    const bold = documentSchema.marks.strong?.create();
    if (!bold) throw new Error('No strong mark');
    const pages = ['Alpha beta', 'Gamma delta', 'Epsilon zeta'].map((text) =>
      create('page', null, [
        create('page_header', null, [create('paragraph', null, 'Header')]),
        create('page_content', null, [
          create('paragraph', null, text),
          create('paragraph', null, `${text} again`),
        ]),
        create('page_footnotes', null),
        create('page_footer', null, [create('paragraph', null, 'Footer')]),
      ]),
    );
    const doc = create('doc', null, [create('page_section', null, pages)]);
    const map = createProjectionMap(doc);
    const change = new Transform(map.canonical).addMark(0, map.canonical.content.size, bold);
    expect(change.steps.length).toBeGreaterThan(3);
    let mirrored: ProjectionMap = map;
    for (const [index, step] of change.steps.entries()) {
      const next = mirrored.mirror(step, change.docs[index + 1] ?? change.doc);
      if (!next) throw new Error('Formatting did not mirror');
      mirrored = next.map;
    }
    // Marks move no position: the map runs through as many step maps as before.
    expect(mirrored.length).toBe(map.length);
    for (let pos = 0; pos <= map.canonical.content.size; pos += 1) {
      expect(mirrored.toProjection(pos)).toBe(map.toProjection(pos));
    }
    expect(textOf(mirrored.projection)).toBe(textOf(doc));
  });

  it.each(['inside the replacement', 'after the replacement'] as const)(
    'DOCE-PAGINATION-7.9 preserves the browser selection %s when an edit echoes across a page break',
    (where) => {
      const fragments = ['ABCD', 'EFGH'].map((text, index) =>
        create('paragraph', { dataId: 'split', splitPartIndex: index }, text),
      );
      const tail = create('paragraph', { dataId: 'tail' }, 'Trailing');
      const pages = fragments.map((fragment, index) =>
        create('page', null, [
          create('page_header', null),
          create('page_content', null, index ? [fragment, tail] : [fragment]),
          create('page_footnotes', null),
          create('page_footer', null),
        ]),
      );
      const doc = create('doc', null, [create('page_section', null, pages)]);
      const map = createProjectionMap(doc);
      const projection = EditorState.create({ doc });
      const canonical = EditorState.create({ doc: map.canonical });
      const tr = projection.tr.insertText(
        'x'.repeat(200),
        positionOf(doc, 'C'),
        positionOf(doc, 'G'),
      );
      const selected = (document: Node) =>
        where === 'inside the replacement'
          ? positionOf(document, 'xxx') + 100
          : positionOf(document, 'Trailing') + 1;
      tr.setSelection(TextSelection.create(tr.doc, selected(tr.doc)));
      const routed = routeDomChange(tr, { map, canonical, projection });
      if (!routed) throw new Error('The edit should route.');
      expect(routed.projection.steps.length).toBeGreaterThan(1);
      expect(routed.projection.selection.head).toBe(selected(routed.projection.doc));
      expect(routed.canonical.selection.head).toBe(selected(routed.canonical.doc));
    },
  );

  it.each([0, 2])(
    'DOCE-PAGINATION-7.9 keeps a selection of length %i in the edited repeated table header',
    (length) => {
      const { combined: doc } = repeatedHeaderPages();
      const map = createProjectionMap(doc);
      const from = secondHeader(doc, 'Header');
      const projection = EditorState.create({
        doc,
        selection: TextSelection.create(doc, from + 2),
      });
      const canonical = EditorState.create({
        doc: map.canonical,
        selection: TextSelection.create(map.canonical, positionOf(map.canonical, 'Header') + 2),
      });
      const tr = projection.tr.insertText('Z', from + 2);
      tr.setSelection(TextSelection.create(tr.doc, from + 3, from + 3 - length));
      const routed = routeDomChange(tr, { map, canonical, projection });
      if (!routed) throw new Error('The header edit should route.');
      expect(routed.projection.steps).toHaveLength(2);
      const repeated = secondHeader(routed.projection.doc, 'HeZader');
      expect(routed.projection.selection.anchor).toBe(repeated + 3);
      expect(routed.projection.selection.head).toBe(repeated + 3 - length);
      const original = positionOf(routed.canonical.doc, 'HeZader');
      expect(routed.canonical.selection.anchor).toBe(original + 3);
      expect(routed.canonical.selection.head).toBe(original + 3 - length);
    },
  );

  it('DOCE-PAGINATION-7.9 restores both ends of the repeated table header selection on undo', () => {
    const { combined: doc } = repeatedHeaderPages();
    const map = createProjectionMap(doc);
    const from = secondHeader(doc, 'Header');
    const selection = TextSelection.create(doc, from + 1, from + 4);
    const projection = EditorState.create({ doc, selection });
    const selected = canonicalSelection(map, selection, map.canonical);
    if (!selected) throw new Error('The header selection should map.');
    const canonical = EditorState.create({
      doc: map.canonical,
      selection: selected,
      plugins: [history()],
    });
    const routed = routeDomChange(projection.tr.insertText('XZ'), { map, canonical, projection });
    if (!routed) throw new Error('The header replacement should route.');
    const edited = canonical.apply(routed.canonical);
    const transactions: Transaction[] = [];
    expect(undo(edited, (tr) => transactions.push(tr))).toBe(true);
    const [tr] = transactions;
    if (!tr) throw new Error('The replacement should be undone.');
    const mirrored = mirrorChange(
      { projection: projection.apply(routed.projection), map: routed.map, rules: FRAGMENT_RULES },
      { from: edited.doc, canonical: edited.apply(tr), tr },
    );
    if (!mirrored) throw new Error('The header undo should mirror.');
    const restored = secondHeader(mirrored.tr.doc, 'Header');
    expect([mirrored.tr.selection.anchor, mirrored.tr.selection.head]).toEqual([
      restored + 1,
      restored + 4,
    ]);
  });

  it('DOCE-PAGINATION-7.9 keeps an authored header-shaped row independent when headers do not repeat', () => {
    const { combined: doc } = repeatedHeaderPages(false);
    const map = createProjectionMap(doc);
    const projection = EditorState.create({ doc });
    const canonical = EditorState.create({ doc: map.canonical });
    const edit = projection.tr.insertText('Z', positionOf(doc, 'Header') + 2);
    const routed = routeDomChange(edit, { map, canonical, projection });
    if (!routed) throw new Error('The header edit should route.');
    const text = 'IntroductionHeZaderFirst body rowHeaderSecond body row';
    expect(textOf(routed.projection.doc)).toBe(text);
    expect(textOf(routed.canonical.doc)).toBe(text);
  });

  it.each(['table', null])(
    'DOCE-PAGINATION-7.9 mirrors edits only to actual copies beside an equal authored row (table id %s)',
    (tableId) => {
      const { combined: doc } = repeatedHeaderPages(true, true, tableId);
      const map = createProjectionMap(doc);
      const projection = EditorState.create({ doc });
      const canonical = EditorState.create({ doc: map.canonical });
      const copy = secondHeader(doc, 'Header');
      const edit = projection.tr.insertText('Z', copy + 2);
      const routed = routeDomChange(edit, { map, canonical, projection });
      if (!routed) throw new Error('The header edit should route.');
      expect(routed.projection.steps).toHaveLength(2);
      expect(textOf(routed.projection.doc)).toBe(
        'IntroductionHeZaderFirst body rowHeZaderHeaderSecond body row',
      );
      expect(textOf(routed.canonical.doc)).toBe(
        'IntroductionHeZaderFirst body rowHeaderSecond body row',
      );
    },
  );

  it('DOCE-PAGINATION-7.9 keeps a selection in the repeated table header after repagination', () => {
    const { separate: doc, combined } = repeatedHeaderPages();
    const map = createProjectionMap(doc);
    const from = secondHeader(doc, 'Header');
    const selection = TextSelection.create(doc, from + 1, from + 5);
    const canonical = canonicalSelection(map, selection, map.canonical);
    if (!canonical) throw new Error('The header selection should map.');
    const tr = EditorState.create({ doc, selection }).tr;
    repaginate(tr, combined);
    expect(tr.doc.eq(combined)).toBe(true);
    const reflowed = createProjectionMap(tr.doc);
    const shown = projectionSelection(reflowed, canonical, nearAfter(selection, tr));
    const repeated = secondHeader(tr.doc, 'Header');
    expect([shown.anchor, shown.head]).toEqual([repeated + 1, repeated + 5]);
  });

  it('DOCE-PAGINATION-1.8 preserves positions in both columns through joining and repagination', () => {
    const column = (id: string, part: number, value: string) =>
      create('layout_column', null, [
        create('paragraph', { dataId: id, splitPartIndex: part }, value),
      ]);
    const pages = [0, 1, 2].map((part) =>
      create('page', null, [
        create('page_header', null),
        create('page_content', null, [
          create('layout_section', { preset: 'halves', splitPartIndex: part }, [
            column('left', part, ['alpha ', 'bravo ', 'charlie'][part] ?? ''),
            column('right', part, ['delta ', 'echo ', 'foxtrot'][part] ?? ''),
          ]),
        ]),
        create('page_footnotes', null),
        create('page_footer', null),
      ]),
    );
    const paged = create('doc', null, [create('page_section', null, pages)]);
    const map = createProjectionMap(paged);
    expect(textOf(map.canonical)).toBe('alpha bravo charliedelta echo foxtrot');
    expectExact(map, paged, map.canonical);
    const split = new Transform(map.canonical);
    repaginate(split, paged);
    expect(split.doc.eq(paged)).toBe(true);
    for (const pos of textPositions(map.canonical)) {
      const at = split.mapping.mapResult(pos, 1);
      expect(at.deletedAcross).toBe(false);
      expect(charAt(split.doc, at.pos)).toBe(charAt(map.canonical, pos));
    }
  });

  it('DOCE-PAGINATION-4.5 DOCE-PAGINATION-7.9 keeps a header-shaped body row independent', () => {
    const cell = (text: string, header = false, rowspan = 1) =>
      create(header ? 'table_header' : 'table_cell', { rowspan }, [
        create('paragraph', null, text),
      ]);
    const row = (id: string, ...cells: Node[]) => create('table_row', { dataId: id }, cells);
    const table = create('table_figure', null, [
      create('table_caption', null),
      create('table', { dataId: 'spanning-table' }, [
        row('original-header', cell('H1', true, 2), cell('H2', true)),
        row('mixed-body', cell('Bridge')),
        row('header-like-body', cell('Other', true), cell('Heading', true)),
        row('body-one', cell('One'), cell('Two')),
        row('body-two', cell('Three'), cell('Four')),
      ]),
    ]);
    const split = splitTableFigureWith(true);
    const first = split(
      {
        node: table,
        height: 100,
        marginTop: 0,
        marginBottom: 0,
        measurement: {
          kind: 'container',
          children: Array.from({ length: 5 }, (_, i) => ({ top: i * 20, bottom: (i + 1) * 20 })),
        },
      },
      40,
    );
    const tail = first?.tail[0];
    if (!first || !tail) throw new Error('The table should span multiple pages.');
    expect(textOf(tail.node)).toBe('OtherHeadingOneTwoThreeFour');
    const next = split(tail, 20);
    expect(next?.head.node.textContent).toBe('OtherHeading');
    expect(next?.tail[0]?.node.textContent).toBe('OneTwoThreeFour');

    const page = create('page', null, [
      create('page_header', null),
      create('page_content', null, [table]),
      create('page_footnotes', null),
      create('page_footer', null),
    ]);
    const whole = create('doc', null, [create('page_section', null, [page])]);
    const projected = projectDocument(whole, [[[first.head.node], [tail.node]]]);
    const map = createProjectionMap(projected);
    expect(hasSameStructure(map.canonical, whole)).toBe(true);
    expectExact(map, projected, map.canonical);

    const at = positionOf(map.canonical, 'H1');
    const canonical = new Transform(map.canonical).insert(at, documentSchema.text('Edited '));
    const [step] = canonical.steps;
    if (!step) throw new Error('The header should be editable.');
    const mirrored = map.mirror(step, canonical.doc);
    expect(mirrored?.steps).toHaveLength(1);
    expect(mirrored && textOf(mirrored.projection)).toBe(
      'Edited H1H2BridgeOtherHeadingOneTwoThreeFour',
    );
    if (!mirrored) throw new Error('The header edit should map.');
    expectExact(mirrored.map, mirrored.projection, canonical.doc);
  });

  it('DOCE-PAGINATION-7.9 routes every step from a later copy to the same footnote', () => {
    const doc = repeatedNote();
    const map = createProjectionMap(doc);
    const { from } = secondNote(doc);
    const projection = EditorState.create({
      doc,
      selection: TextSelection.create(doc, from + 4),
    });
    const selection = canonicalSelection(map, projection.selection, map.canonical);
    if (!selection) throw new Error('The note selection should map');
    const canonical = EditorState.create({ doc: map.canonical, selection });
    const tr = projection.tr.insertText('longer ', from + 4);
    tr.insertText(' than before', from + 20);
    const routed = routeDomChange(tr, { map, canonical, projection });
    expect(routed && textOf(routed.canonical.doc)).toBe(
      'FirstSecondOne longer two three than before.',
    );
    expect(routed && textOf(routed.projection.doc)).toBe(
      'FirstOne longer two three than before.SecondOne longer two three than before.',
    );
  });

  it('DOCE-PAGINATION-7.9 keeps the selected range in a repeated footnote after reflow', () => {
    const doc = repeatedNote([['First', 'Filler'], ['Second']]);
    const map = createProjectionMap(doc);
    const copy = secondNote(doc);
    const selection = TextSelection.create(doc, copy.from + 4, copy.from + 7);
    const tr = EditorState.create({ doc, selection }).tr;
    repaginate(tr, repeatedNote([['First'], ['Filler', 'Second']]));
    const reflowed = createProjectionMap(tr.doc);
    const canonical = canonicalSelection(map, selection, map.canonical);
    if (!canonical) throw new Error('The note selection should map');
    const at = secondNote(tr.doc).from;
    const near = nearAfter(selection, tr);
    expect([near.from, near.to]).toEqual([at + 4, at + 7]);
    expect(projectionSelection(reflowed, canonical, near).eq(near)).toBe(true);
  });

  // 60 generated documents, in groups that each stay well inside the timeout on a loaded runner.
  it.each([1, 16, 31, 46])(
    'DOCE-PAGINATION-7.9 maps every character between a generated projection and its canonical document (documents %i on)',
    (first) => {
      for (let seed = first; seed < first + 15; seed += 1) {
        const rng = random(seed);
        const generated = generate(rng);
        const projection = project(rng, generated);
        const map = createProjectionMap(projection);
        const whole = map.canonical;
        expect(hasSameStructure(whole, generated.whole), `seed ${String(seed)}`).toBe(true);
        expectExact(map, projection, whole);
      }
    },
  );

  // 1,000 edits in all: 40 documents of 25 edits, in groups that each stay well inside the timeout.
  it.each([1, 11, 21, 31])(
    'DOCE-PAGINATION-7.9 keeps the mapping exact through generated edits mirrored either way (documents %i on)',
    (first) => {
      let edits = 0;
      for (let seed = first; seed < first + 10; seed += 1) {
        const rng = random(seed * 7919);
        const projection = project(rng, generate(rng));
        const map = createProjectionMap(projection);
        const whole = map.canonical;
        const pair: Pair = { map, projection, canonical: whole };
        for (let step = 0; step < 25; step += 1) {
          const fromProjection = rng.next() < 0.4;
          const tr = fromProjection ? null : canonicalEdit(rng, pair.canonical);
          const ok = fromProjection
            ? routeProjectionInput(rng, pair)
            : !tr || mirrorCanonical(pair, tr);
          expect(ok, `seed ${String(seed)} edit ${String(step)}`).toBe(true);
          edits += 1;
          const joined = joinDocumentPages(pair.projection).doc;
          expect(
            hasSameStructure(joined, pair.canonical),
            `seed ${String(seed)} edit ${String(step)}`,
          ).toBe(true);
        }
        expectExact(pair.map, pair.projection, pair.canonical);
        // A layout rebuilds the map from the page transform and starts it over.
        expectExact(createProjectionMap(pair.projection), pair.projection, pair.canonical);
      }
      expect(edits).toBe(250);
    },
  );
});
