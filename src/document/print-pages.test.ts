import type { Attrs, Node } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeCanvas } from '../../test/canvas-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import { mathOf, standInMathLayouter } from '../../test/math-layout-fixtures.js';
import { node, page, pagesDocument, pagesState, stubEngine } from '../../test/pages-fixtures.js';
import { createContents, printedContents } from '../engine/contents.js';
import { createObjectViews } from '../engine/object-views.js';
import { createParagraphNumbering } from '../engine/paragraph-numbering.js';
import type { ContentsDrawn } from '../layout-engine/blocks/types.js';
import type { TextLine } from '../layout-engine/line-table.js';
import { placeMath } from '../layout-engine/math-atoms.js';
import { BASE_TEMPLATE, type TemplateFile } from '../model/index.js';
import { createBlockEdges } from '../pagination/block-edges.js';
import { canonicalDecorations } from '../pagination/canonical-decorations.js';
import { engineMath } from '../pagination/engine-math.js';
import { engineNumbers } from '../pagination/engine-numbers.js';
import { engineObjects } from '../pagination/engine-objects.js';
import { forcedRegions } from '../pagination/forced-regions.js';
import { markLayout } from '../pagination/layout-marks.js';
import { pagesLayout } from '../pagination/pages-layout.js';
import { createPaginationCounter } from '../pagination/pagination-stats.js';
import { createProjectionMap } from '../pagination/projection-map.js';
import { createPagesTextEngine } from '../pagination/text-engine.js';
import type { DrawnLines } from '../pagination/text-engine-types.js';
import { isJsonObject, isJsonValue } from '../utils/value-guards.js';
import { linesContent } from './print-lines.js';
import { drawLayoutPages, renderLayoutPrintPage } from './print-pages.js';
import { isPrintElement } from './print-tree.js';

const text = (value: string, marks: string[] = []) =>
  documentSchema.text(
    value,
    marks.map((name) => documentSchema.mark(name)),
  );
const paragraph = (content: Node[], attrs: Attrs = {}) => node('paragraph', attrs, content);
const counterRegion = (key: string) => [
  paragraph([text('Report '), node('template_variable', { variableKey: key })]),
];

const countersIn = (root: ParentNode) =>
  [...root.querySelectorAll<HTMLElement>('[data-template-variable].de-forced-lines__reserved')].map(
    (counter) => ({
      digits: counter.textContent,
      width: Number.parseFloat(counter.style.getPropertyValue('--de-reserved-width')),
      lines: counter.parentElement?.getAttribute('data-lines'),
    }),
  );

const views: EditorView[] = [];
afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
});

// The pages as the editor's view draws them, and as the static render draws their layout.
function bothDrawings(doc: Node, engine = stubEngine(), template: TemplateFile = BASE_TEMPLATE) {
  const state = pagesState(doc, engine);
  const view = new EditorView(document.createElement('div'), { state, editable: () => false });
  views.push(view);
  const layout = pagesLayout(state);
  if (!layout) throw new Error('no layout');
  const printed = new DOMParser().parseFromString(
    renderLayoutPrintPage(layout, template),
    'text/html',
  );
  return { view: view.dom, printed, rules: printed.head.textContent };
}

it('DOCE-PAGINATION-11.2 DOCE-PAGINATION-13.3 draws stored template output on the measured lines', () => {
  installFakeCanvas();
  const template: TemplateFile = {
    ...BASE_TEMPLATE,
    page: { size: 'US Letter', margins: { left: '370px', right: '370px' } },
  };
  const output = node('dynamic_template', { templateHtml: '<p>{{document.name}}</p>' }, [
    paragraph([text('Annual operations review')]),
  ]);
  const doc = pagesDocument([page([output])]);
  const engine = createPagesTextEngine({ template });
  try {
    engine.number(doc);
    const { view, printed } = bothDrawings(doc, engine, template);
    const editorBlock = view.querySelector('.template-output p');
    const printedBlock = printed.querySelector('.template-output p');
    const lines = engine.nestedLines(output, null).get(output.child(0))?.lines.length ?? 0;
    expect(lines).toBeGreaterThan(1);
    expect(editorBlock?.getAttribute('data-lines')).toBe(String(lines));
    expect(printedBlock?.getAttribute('data-lines')).toBe(String(lines));
    expect(printedBlock?.innerHTML).toBe(editorBlock?.innerHTML);
  } finally {
    engine.destroy();
  }
});

it('DOCE-PAGINATION-11.10 draws the same indivisible region counters in editor, print and viewer', () => {
  installFakeCanvas();
  const template: TemplateFile = {
    ...BASE_TEMPLATE,
    page: { size: 'US Letter', margins: { left: '384px', right: '384px' } },
  };
  const header = counterRegion('page.current');
  const footer = counterRegion('page.total');
  const doc = pagesDocument(
    [9, 10, 10_000].map((pageNumber) =>
      page([paragraph([text('Body')])], {
        header,
        footer,
        pageNumber,
        totalPages: 10_000,
      }),
    ),
  );
  const engine = createPagesTextEngine({ template });
  try {
    engine.number(doc);
    const state = pagesState(doc, engine, [forcedRegions()]);
    const view = new EditorView(document.createElement('div'), { state, editable: () => false });
    views.push(view);
    const layout = pagesLayout(state);
    if (!layout) throw new Error('no layout');
    const shown = countersIn(view.dom);
    expect(shown.map(({ digits, lines }) => [digits, lines])).toEqual([
      ['9', '2'],
      ['10000', '2'],
      ['10', '2'],
      ['10000', '2'],
      ['10000', '2'],
      ['10000', '2'],
    ]);
    expect(shown[0]?.width).toBe(shown[2]?.width);
    expect(shown[4]?.width).toBeGreaterThan(shown[2]?.width ?? 0);
    expect(countersIn(parse(renderLayoutPrintPage(layout, template)))).toEqual(shown);
    const sheets = drawLayoutPages(layout, template).sections[0]?.pages ?? [];
    expect(sheets.flatMap((each) => countersIn(parse(each.html())))).toEqual(shown);
  } finally {
    engine.destroy();
  }
});

const directions = (root: ParentNode) =>
  [...root.querySelectorAll<HTMLElement>('p.de-forced-lines')].map((each) => each.dir);
const hooks = (each: HTMLElement) => [each.className, each.dataset.lines];

const math = (latex: string) => node('math_inline', null, [documentSchema.text(latex)]);

// Each end and the element before it, a node's tag.
const ends = (root: ParentNode) =>
  [...root.querySelectorAll('p .de-forced-lines__end')].map((end) => [
    end.previousElementSibling?.tagName,
    end.childNodes.length,
  ]);

const numbers = (pre: Element | undefined) =>
  [...(pre?.querySelectorAll('.de-code-gutter__number') ?? [])].map((each) => each.textContent);

const gutters = (root: ParentNode) =>
  [...root.querySelectorAll<HTMLElement>('pre')].map((pre) => ({
    digits: pre.style.getPropertyValue('--de-code-gutter-digits'),
    number: pre.querySelector('.de-code-gutter__number')?.textContent,
    wraps: pre.querySelectorAll('.de-code-gutter__text br').length,
  }));

const variable = (key: string) => node('template_variable', { variableKey: key });

const details = (root: ParentNode) => {
  const block = root.querySelector('p[data-id=p1]');
  const value = block?.querySelector('[data-template-variable]');
  const box = value?.querySelector<HTMLElement>('.de-forced-lines__reserved');
  return {
    indent: value?.previousElementSibling?.getAttribute('style'),
    rowIndents: [...(value?.querySelectorAll('.de-forced-lines__indent') ?? [])].map((indent) =>
      indent.getAttribute('style'),
    ),
    value: value?.textContent,
    width: box?.style.getPropertyValue('--de-reserved-width'),
    reserved: box?.textContent,
    feed: box?.nextSibling?.textContent,
  };
};

const drawn = (root: ParentNode) =>
  [...(root.querySelector('p [data-template-variable]')?.children ?? [])].map((each) => [
    each.className.replace(' ProseMirror-widget', '').replace('ProseMirror-widget', ''),
    each.textContent,
  ]);

const variableWordParts = (root: ParentNode) => {
  const words = [...(root.querySelector('p [data-template-variable]')?.children ?? [])];
  return words.map((word) =>
    [...word.childNodes].map((each) =>
      each instanceof Element
        ? `${each.className}|${each.getAttribute('style') ?? ''}`
        : (each.textContent ?? ''),
    ),
  );
};

// Each end, the content before it and the text after it.
const forcedLineEnds = (root: ParentNode) =>
  [...root.querySelectorAll('p .de-forced-lines__end')].map((end) => [
    end.previousSibling?.textContent,
    end.childNodes.length,
    end.nextSibling?.textContent,
  ]);

const objectBoxHooks = (root: ParentNode) => {
  const element = root.querySelector<HTMLElement>('.de-object-box');
  return [
    element?.dataset.objectBox,
    ...['--de-object-width', '--de-object-height', '--de-object-baseline'].map((name) =>
      element?.style.getPropertyValue(name),
    ),
  ];
};

const variableHooks = (root: ParentNode) =>
  [...root.querySelectorAll('p [data-template-variable]')].map((each) => [
    each.className,
    each.getAttribute('style'),
    each.firstElementChild?.textContent,
  ]);

// The line ends after the variable, in an element of its own.
const variableLineEnds = (root: ParentNode) =>
  [...root.querySelectorAll('p .de-forced-lines__end')].map(
    (end) => end.previousElementSibling?.getAttribute('data-template-variable') ?? null,
  );

describe('renderLayoutPrintPage', () => {
  it('DOCE-PAGINATION-13.3 draws each forced block on its lines as the pages view draws it', () => {
    const doc = pagesDocument([
      page([
        paragraph([text('aaaaaa'), text('bbbbbbbbb', ['strong']), text('cccccccccc😀d')], {
          dataId: 'p1',
        }),
        paragraph([text('short')], { dataId: 'p2' }),
      ]),
    ]);
    const { view, printed } = bothDrawings(doc, stubEngine({ perLine: 7 }));
    const drawn = [...view.querySelectorAll('p')];
    const static_ = [...printed.querySelectorAll('p')];
    expect(static_.map((each) => each.innerHTML)).toEqual(drawn.map((each) => each.innerHTML));
    expect(static_.map(hooks)).toEqual(drawn.map(hooks));
    // A mark runs across a line end inside it: one element, its last character in the end hook.
    expect(static_[0]?.querySelectorAll('strong')).toHaveLength(1);
    expect(static_[0]?.querySelectorAll('.de-forced-lines__end')).toHaveLength(3);
  });

  it('DOCE-PAGINATION-13.3 draws math as the pages typeset it, and the line end after it', () => {
    const display = node('math_display', null, [documentSchema.text('y')]);
    const doc = pagesDocument([
      page([
        paragraph([math('x'), text('aaaaaaa'), math('bad'), math('later')], { dataId: 'p1' }),
        display,
      ]),
    ]);
    const state = pagesState(doc, stubEngine({ perLine: 3 }));
    const typeset = {
      tag: 'math',
      attrs: { display: 'inline' },
      children: [{ tag: 'mi', attrs: {}, children: ['x'] }],
    };
    const layout = pagesLayout(state, {
      typesetOf: (each) => {
        if (each.textContent === 'x') return { state: 'ready', math: typeset };
        if (each.textContent === 'y') return { state: 'ready', math: { ...typeset, attrs: {} } };
        if (each.textContent === 'bad') return { state: 'invalid', text: 'Bad', message: 'why' };
        return null;
      },
    });
    if (!layout) throw new Error('no layout');
    const printed = new DOMParser().parseFromString(
      renderLayoutPrintPage(layout, BASE_TEMPLATE),
      'text/html',
    );
    const drawn = [...printed.querySelectorAll<HTMLElement>('.de-math')].map((each) => ({
      display: each.dataset.display,
      state: each.dataset.state,
      html: each.innerHTML,
    }));
    expect(drawn).toEqual([
      { display: 'inline', state: 'ready', html: '<math display="inline"><mi>x</mi></math>' },
      { display: 'inline', state: 'invalid', html: 'Bad' },
      { display: 'inline', state: 'pending', html: 'later' },
      { display: 'display', state: 'ready', html: '<math><mi>x</mi></math>' },
    ]);
    // The math that ends the first line is followed by its line end, an element of its own: a
    // line feed inside the math's inline block would make it a line taller.
    const first = printed.querySelector('.de-math');
    expect(first?.classList.contains('de-forced-lines__end')).toBe(false);
    expect(first?.nextElementSibling?.className).toBe('de-forced-lines__end');
  });

  it('DOCE-PAGINATION-11.2 DOCE-PAGINATION-13.3 ends lines after inline nodes with an element of their own, as the view does', () => {
    const atoms = [
      node('mention', { userId: 'reader', label: 'Reader' }),
      node('image', {
        src: 'leaf.png',
        alt: 'Leaf',
        templateImageWidth: 8,
        templateImageHeight: 8,
      }),
      node('footnote_reference', { footnoteId: 'fn-1' }),
    ];
    // Each line is six letters and a node: the first two end at their node, the last ends the block.
    const content = atoms.flatMap((atom) => [text('aaaaaa'), atom]);
    const doc = pagesDocument([page([paragraph(content, { dataId: 'p1' })])]);
    const { view, printed } = bothDrawings(doc, stubEngine({ perLine: 7 }));
    expect(ends(view)).toEqual([
      ['SPAN', 0],
      ['IMG', 0],
    ]);
    expect(ends(printed)).toEqual(ends(view));
    // No node carries an end hook of its own.
    for (const root of [view, printed])
      expect(root.querySelectorAll('p :not(span:empty).de-forced-lines__end')).toHaveLength(0);
  });

  it('DOCE-PAGINATION-11.2 ends a line at an inline node and the space after it with an element after the space, as the view does', () => {
    // Each line is five letters, a node and a space: the end element follows the space, inside the
    // text, so the browser never breaks between a node wider than its column and its line end.
    const mention = node('mention', { userId: 'reader', label: 'Reader' });
    const content = [text('aaaaa'), mention, text(' bbbbb'), mention, text(' cc')];
    const doc = pagesDocument([page([paragraph(content, { dataId: 'p1' })])]);
    const { view, printed } = bothDrawings(doc, stubEngine({ perLine: 7 }));
    expect(forcedLineEnds(view)).toEqual([
      [' ', 0, 'bbbbb'],
      [' ', 0, 'cc'],
    ]);
    expect(forcedLineEnds(printed)).toEqual(forcedLineEnds(view));
  });

  it('DOCE-PAGINATION-12.11 draws math as SVG at the box the engine placed it at, its MathML kept hidden', () => {
    const atom = node('math_inline', null, [documentSchema.text('ab')]);
    const doc = pagesDocument([page([paragraph([atom], { dataId: 'p1' })])]);
    const laid = standInMathLayouter().layouter.layout(mathOf(['a', 'b']), false, 20);
    if (!laid) throw new Error('the stand-in refused');
    const placed = placeMath({ math: laid }, 10);
    const engine = { ...stubEngine({ perLine: 3 }), mathOf: () => placed };
    const source = { engine: () => engine, version: () => 0 };
    const state = pagesState(doc, engine, [engineMath(source)]);
    const typeset = mathOf(['a', 'b']);
    const layout = pagesLayout(state, { typesetOf: () => ({ state: 'ready', math: typeset }) });
    expect(layout?.math?.[0]?.drawing).toBe(placed);
    if (!layout) throw new Error('no layout');
    const printed = new DOMParser().parseFromString(
      renderLayoutPrintPage(layout, BASE_TEMPLATE),
      'text/html',
    );
    const math = printed.querySelector<HTMLElement>('.de-math');
    expect(math?.dataset.mathLayout).toBe('laid');
    expect(math?.style.getPropertyValue('--de-math-scale')).toBe('0.5');
    expect(math?.style.getPropertyValue('--de-math-width')).toBe('10px');
    const svg = math?.querySelector('svg.de-math__drawing');
    expect(svg?.namespaceURI).toBe('http://www.w3.org/2000/svg');
    expect([svg?.getAttribute('width'), svg?.getAttribute('height')]).toEqual(['10', '9']);
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(svg?.querySelector('rect')).not.toBeNull();
    // The MathML follows the drawing, for screen readers, copy and find.
    expect(math?.lastElementChild?.localName).toBe('math');
  });

  it('DOCE-PAGINATION-14.2 draws a sized node in the box the engine laid it out at, as the pages view does', () => {
    const signature = node('signature', { displayName: 'Ann Lee' });
    const doc = pagesDocument([page([paragraph([text('a'), signature], { dataId: 'p1' })])]);
    const box = { inline: true, width: 120, height: 19, baseline: 19 };
    const engine = {
      ...stubEngine(),
      sizedType: (each: Node) => each.type.name === 'signature',
      objectOf: (each: Node) => (each.type.name === 'signature' ? box : null),
      objectsVersion: () => 1,
    };
    const state = pagesState(doc, engine, [
      engineObjects({ engine: () => engine, version: () => 0 }),
    ]);
    const view = new EditorView(document.createElement('div'), { state, editable: () => false });
    views.push(view);
    const layout = pagesLayout(state);
    expect(layout?.objects).toMatchObject([box]);
    expect(layout?.objects?.[0]?.pos).toBeTypeOf('number');
    if (!layout) throw new Error('no layout');
    const printed = new DOMParser().parseFromString(
      renderLayoutPrintPage(layout, BASE_TEMPLATE),
      'text/html',
    );
    expect(objectBoxHooks(printed)).toEqual(['inline', '120.000px', '19.000px', '19.000px']);
    expect(objectBoxHooks(printed)).toEqual(objectBoxHooks(view.dom));
  });

  it('DOCE-PAGINATION-9.12 prints every block in the document direction, as the pages view draws it', () => {
    const doc = pagesDocument([
      page([
        paragraph([text('\u05e9\u05dc\u05d5\u05dd world')], { dataId: 'h' }),
        paragraph([text('hello')], { dataId: 'l' }),
      ]),
      page([paragraph([text('later part')], { dataId: 'h', splitPartIndex: 1 })]),
    ]);
    const ltr = bothDrawings(doc);
    expect(directions(ltr.printed)).toEqual(['ltr', 'ltr', 'ltr']);
    expect(directions(ltr.printed)).toEqual(directions(ltr.view));
    expect(ltr.printed.documentElement.dir).toBe('ltr');
    const rtl = bothDrawings(doc.type.create({ direction: 'rtl' }, doc.content));
    expect(directions(rtl.printed)).toEqual(['rtl', 'rtl', 'rtl']);
    expect(directions(rtl.printed)).toEqual(directions(rtl.view));
    expect(rtl.printed.documentElement.dir).toBe('rtl');
  });

  it('DOCE-PAGINATION-13.10 prints in the language the pages were laid out in', () => {
    const doc = pagesDocument([page([paragraph([text('kış')], { dataId: 'p' })])]);
    const printed = (language?: string) => {
      const engine = language === undefined ? stubEngine() : { ...stubEngine(), language };
      const layout = pagesLayout(pagesState(doc, engine));
      if (!layout) throw new Error('no layout');
      return new DOMParser().parseFromString(
        renderLayoutPrintPage(layout, BASE_TEMPLATE),
        'text/html',
      );
    };
    expect(printed('tr').documentElement.lang).toBe('tr');
    expect(printed().documentElement.outerHTML).toMatch(/^<html dir="ltr">/u);
  });

  it('DOCE-PAGINATION-12.4 draws a reserved cluster in its box inside a line end, as the view does', () => {
    const doc = pagesDocument([page([paragraph([text('aaaa☃bb☃c')], { dataId: 'p1' })])]);
    const engine = stubEngine({ perLine: 5, reserved: new Set(['☃']) });
    const { view, printed } = bothDrawings(doc, engine);
    const drawn = view.querySelector('p');
    expect(printed.querySelector('p')?.innerHTML).toBe(drawn?.innerHTML);
    const boxes = [...(drawn?.querySelectorAll('.de-forced-lines__reserved') ?? [])];
    expect(boxes.map((box) => [box.textContent, box.getAttribute('style')])).toEqual([
      ['☃', '--de-reserved-width: 16.000px;'],
      ['☃', '--de-reserved-width: 16.000px;'],
    ]);
    // The first ends its line: the line end's element holds the box, so its line feed is outside.
    expect(boxes[0]?.parentElement?.className).toBe('de-forced-lines__end');
    // Inside a justified line, with a line end and an indent beside it.
    const justified = pagesDocument([page([paragraph([text('a ☃ b ☃ c☃')], { dataId: 'p2' })])]);
    const both = bothDrawings(
      justified,
      stubEngine({ perLine: 4, left: 6, justify: true, reserved: new Set(['☃']) }),
    );
    const view2 = both.view.querySelector('p');
    expect(both.printed.querySelector('p')?.innerHTML).toBe(view2?.innerHTML);
    for (const box of view2?.querySelectorAll('.de-forced-lines__reserved') ?? [])
      expect(box.childElementCount).toBe(0);
  });

  it('DOCE-PAGINATION-13.3 draws many reserved boxes without scanning across unrelated content', () => {
    const length = 256;
    let reads = 0;
    const marks = Array.from({ length }, (_, from) => ({
      get from() {
        reads += 1;
        return from;
      },
      to: from + 1,
      class: 'de-forced-lines__reserved',
      inner: true,
    }));
    const block = paragraph([
      text('☃'.repeat(length / 2)),
      text('☃'.repeat(length / 2), ['strong']),
    ]);
    const trees = linesContent(block, marks, {
      pos: 0,
      drawing: { draw: (_node, drawn) => drawn },
    });
    expect(trees).toHaveLength(length / 2 + 1);
    const strong = trees.at(-1);
    expect(strong && isPrintElement(strong) && strong.tag).toBe('strong');
    expect(strong && isPrintElement(strong) && strong.children).toHaveLength(length / 2);
    expect(reads).toBeLessThanOrEqual(length * 4);
  });

  it('DOCE-PAGINATION-13.3 DOCE-PAGINATION-9.6 draws code and linked code on their lines as tokens, beside the gutter the pages drew', () => {
    const doc = pagesDocument([
      page([
        node('code_figure', null, [
          node('code_caption', null, [text('Listing')]),
          node('code_block', { dataId: 'c1', language: 'typescript', codeLineStart: 9 }, [
            text('const longer = 1;\nx'),
          ]),
        ]),
        node('linked_code_block', {
          dataId: 'l1',
          code: 'return value;\n',
          startLine: 999,
          language: 'typescript',
        }),
      ]),
    ]);
    const { printed } = bothDrawings(doc, stubEngine({ perLine: 7, inset: 24 }));
    const [code, linked] = [...printed.querySelectorAll('pre')];
    for (const pre of [code, linked]) {
      // The gutter is just before the code, and hidden.
      expect(pre?.querySelector('.de-code-gutter')?.getAttribute('aria-hidden')).toBe('true');
      expect(pre?.querySelector('.de-code-gutter + code')).not.toBeNull();
      expect(pre?.querySelectorAll('code .de-code-token').length).toBeGreaterThan(0);
      expect(pre?.querySelectorAll('code .de-forced-lines__end').length).toBeGreaterThan(0);
    }
    expect(numbers(code)).toEqual(['9', '10']);
    // Linked code's last line feed starts no line, and its text is drawn from its attributes.
    expect(numbers(linked)).toEqual(['999']);
    expect(linked?.querySelector('code')?.textContent).toBe('return value;\n');
    expect(linked?.getAttribute('style')).toContain('--de-code-gutter-digits: 3');
    expect(code?.querySelectorAll('.de-code-gutter__text br').length).toBeGreaterThan(0);
    // Without a gutter on the pages, none in print.
    const plain = bothDrawings(doc, stubEngine({ perLine: 7 })).printed;
    expect(plain.querySelector('.de-code-gutter')).toBeNull();
    expect(plain.querySelectorAll('pre .de-code-token').length).toBeGreaterThan(0);
  });

  it('DOCE-PAGINATION-13.3 keeps the whole gutter width in a saved layout of split code', () => {
    const parts = { splitPartIndex: 0, codeGutterDigits: 4 };
    const code = node('code_figure', { splitPartIndex: 0 }, [
      node('code_caption', null),
      node('code_block', { ...parts, codeLineStart: 998 }, [text('ABCDEFGHIJKL')]),
    ]);
    const linked = node('linked_code_block', { ...parts, startLine: 998, code: 'ABCDEFGHIJKL' });
    const state = pagesState(
      pagesDocument([page([code, linked])]),
      stubEngine({ perLine: 11, inset: 34 }),
      [createObjectViews({ lineNumbers: 'all' })],
    );
    const view = new EditorView(document.createElement('div'), { state, editable: () => false });
    views.push(view);
    const layout = pagesLayout(state);
    if (!layout) throw new Error('no layout');
    const print = (snapshot: typeof layout) =>
      new DOMParser().parseFromString(renderLayoutPrintPage(snapshot, BASE_TEMPLATE), 'text/html');
    expect(gutters(view.dom)).toEqual([
      { digits: '4', number: '998', wraps: 1 },
      { digits: '4', number: '998', wraps: 1 },
    ]);
    const saved = structuredClone(layout);
    expect(gutters(print(saved))).toEqual(gutters(view.dom));
    // A layout saved before code blocks recorded their gutter digits.
    const oldDoc: unknown = JSON.parse(
      JSON.stringify(layout.doc, <V>(key: string, value: V) =>
        key === 'codeGutterDigits' ? undefined : value,
      ),
    );
    if (!isJsonObject(oldDoc)) throw new Error('The layout holds its document as JSON.');
    const old = { ...layout, doc: oldDoc };
    expect(gutters(print(old)).map(({ digits }) => digits)).toEqual(['3', '3']);
  });

  it('DOCE-PAGINATION-11.13 draws a page variable in the text in its box, with its line end, as the view does', () => {
    const doc = pagesDocument([
      page([
        paragraph([text('Page '), variable('page.current'), text(' of '), variable('page.total')], {
          dataId: 'p1',
        }),
      ]),
    ]);
    // The first line ends at the page's number.
    const { view, printed } = bothDrawings(doc, stubEngine({ perLine: 7, pageBox: 24 }));
    expect(variableHooks(view)).toEqual([
      ['de-forced-lines__reserved', '--de-reserved-width: 24.000px;', '1'],
      ['de-forced-lines__reserved', '--de-reserved-width: 24.000px;', '1'],
    ]);
    expect(variableHooks(printed)).toEqual(variableHooks(view));
    expect(variableLineEnds(view)).toEqual(['page.current']);
    expect(variableLineEnds(printed)).toEqual(variableLineEnds(view));
  });

  it('DOCE-PAGINATION-9.5 DOCE-PAGINATION-13.3 draws a projected reserved row and its indents in the editor and print', () => {
    const variable = node('template_variable', { variableKey: 'document.title' });
    const laid = pagesDocument([page([paragraph([variable], { dataId: 'p1' })])]);
    const doc = laid.type.create(
      { values: { 'document.title': 'alpha\nאב  ב\nomega' } },
      laid.content,
    );
    const engine = stubEngine();
    engine.lines = () => ({
      width: 100,
      lines: [
        { from: 0, to: 1, width: 30, left: 35, top: 0, height: 20, end: 'break', side: -1 },
        { from: 1, to: 1, width: 42, left: 29, top: 20, height: 20, end: 'break', side: 1 },
        { from: 1, to: 2, width: 30, left: 35, top: 40, height: 20, end: 'end', side: 5 },
      ],
      height: 60,
      overhead: 0,
      justify: false,
      valueBoxes: [{ at: 1, side: 2, through: 4, width: 42 }],
    });
    const { view, printed } = bothDrawings(doc, engine);
    expect(details(view)).toEqual({
      indent: '--de-line-indent: 35.000px',
      rowIndents: ['--de-line-indent: 29.000px', '--de-line-indent: 35.000px'],
      value: 'alpha\nאב  ב\nomega',
      width: '42.000px',
      reserved: 'אב  ב',
      feed: '\n',
    });
    expect(details(printed)).toEqual(details(view));
  });

  it('DOCE-PAGINATION-9.5 draws a variable’s value word by word with the breaks among its words, as the view does', () => {
    const variable = node('template_variable', { variableKey: 'document.title' });
    const laid = pagesDocument([page([paragraph([text('Title '), variable], { dataId: 'p1' })])]);
    const doc = laid.type.create(
      { ...laid.attrs, values: { 'document.title': 'aaaa bbbb cccc' } },
      laid.content,
    );
    const engine = stubEngine();
    // `Title ` and `aaaa ` on the first line, `bbbb ` on the second and `cccc` on the third, each
    // later line starting inside the variable (offset 7), before its first word's element.
    engine.lines = () => ({
      width: 100,
      lines: [
        { from: 0, to: 7, width: 10, left: 0, top: 0, height: 20, end: 'wrap' },
        { from: 7, to: 7, width: 10, left: 0, top: 20, height: 20, end: 'wrap', side: 1 },
        { from: 7, to: 8, width: 10, left: 0, top: 40, height: 20, end: 'end', side: 3 },
      ],
      height: 60,
      overhead: 0,
      justify: false,
    });
    const { view, printed } = bothDrawings(doc, engine);
    expect(drawn(view)).toEqual([
      ['', 'aaaa '],
      ['de-forced-lines__break', ''],
      ['', 'bbbb '],
      ['de-forced-lines__break', ''],
      ['', 'cccc'],
    ]);
    expect(drawn(printed)).toEqual(drawn(view));
  });

  it('DOCE-PAGINATION-9.5 DOCE-PAGINATION-11.2 breaks a value’s word wider than its line where the engine does, as the view does', () => {
    const variable = node('template_variable', { variableKey: 'document.title' });
    const laid = pagesDocument([page([paragraph([text('At '), variable], { dataId: 'p1' })])]);
    const value = `${'x'.repeat(32)} yy`;
    const doc = laid.type.create(
      { ...laid.attrs, values: { 'document.title': value } },
      laid.content,
    );
    const engine = stubEngine();
    // `At ` and 12 letters of the long word, 12 more, then its last 8 and `yy`: the later lines
    // start inside the variable (offset 4), inside its first word, the last one indented.
    engine.lines = () => ({
      width: 100,
      lines: [
        { from: 0, to: 4, width: 10, left: 0, top: 0, height: 20, end: 'wrap' },
        {
          from: 4,
          to: 4,
          width: 10,
          left: 0,
          top: 20,
          height: 20,
          end: 'wrap',
          side: 0,
          inWord: true,
          wordOffset: 12,
        },
        {
          from: 4,
          to: 5,
          width: 10,
          left: 5,
          top: 40,
          height: 20,
          end: 'end',
          side: 0,
          inWord: true,
          wordOffset: 24,
        },
      ],
      height: 60,
      overhead: 0,
      justify: false,
    });
    const { view, printed } = bothDrawings(doc, engine);
    expect(variableWordParts(view)).toEqual([
      [
        'x'.repeat(12),
        'de-forced-lines__break|',
        'x'.repeat(12),
        'de-forced-lines__break|--de-line-indent: 5.000px',
        'xxxxxxxx ',
      ],
      ['yy'],
    ]);
    expect(variableWordParts(printed)).toEqual(variableWordParts(view));
    // The variable's text, what a reader copies, is the value unbroken.
    expect(view.querySelector('p [data-template-variable]')?.textContent).toBe(value);
  });

  it('DOCE-PAGINATION-13.3 draws numbered headings, indents and justified lines', () => {
    const heading = node('heading', { level: 1, dataId: 'h1' }, [text('Scope of the plan')]);
    const doc = pagesDocument([page([heading])]);
    const engine = stubEngine({ left: 12, justify: true, headings: new Map([[5, '1 ']]) });
    const { view, printed } = bothDrawings(doc, engine);
    const static_ = printed.querySelector('h1');
    expect(static_?.getAttribute('data-number')).toBe('1 ');
    expect(static_?.innerHTML).toBe(view.querySelector('h1')?.innerHTML);
    // The first line's indent is the heading's, before its number; later lines start indented.
    // Both drawings take the lines' planned height (DOCE-PAGINATION-10.10).
    expect(static_?.getAttribute('style')).toBe(
      '--de-first-indent: 12.000px; --de-lines-height: 40px',
    );
    expect(view.querySelector('h1')?.getAttribute('style')).toBe(
      '--de-first-indent: 12.000px; --de-lines-height: 40px;',
    );
    expect(static_?.querySelector('.de-forced-lines__start')?.getAttribute('style')).toBe(
      '--de-line-indent: 12.000px;',
    );
    // A justified line 12px in fills only the room after its indent.
    expect(static_?.querySelector('.de-forced-lines__justified')?.getAttribute('style')).toBe(
      '--de-word-spacing: 39.000px;',
    );
  });

  it('DOCE-PAGINATION-13.4 prints every page with its own header and footer and variables', () => {
    const footer = [
      paragraph([
        text('Page '),
        node('template_variable', { variableKey: 'page.current' }),
        text(' of '),
        node('template_variable', { variableKey: 'page.total' }),
      ]),
    ];
    const header = [paragraph([text('Field notes')])];
    const doc = pagesDocument([
      page([paragraph([text('One')])], { header, footer, pageNumber: 1, totalPages: 3 }),
      page([paragraph([text('Two')])], { header, footer, pageNumber: 2, totalPages: 3 }),
      page([paragraph([text('Three')])], { header, footer, pageNumber: 3, totalPages: 3 }),
    ]);
    const { printed, rules } = bothDrawings(doc);
    const pages = [...printed.querySelectorAll('.pm-page')];
    expect(pages).toHaveLength(3);
    expect(pages.map((each) => each.querySelector('.pm-page-header')?.textContent)).toEqual([
      'Field notes',
      'Field notes',
      'Field notes',
    ]);
    expect(pages.map((each) => each.querySelector('.pm-page-footer')?.textContent)).toEqual([
      'Page 1 of 3',
      'Page 2 of 3',
      'Page 3 of 3',
    ]);
    const root = printed.querySelector('.de-document-editor');
    expect(root?.getAttribute('data-text-layout')).toBe('pretext');
    expect(root?.getAttribute('data-print')).toBe('true');
    expect(root?.firstElementChild?.className).toBe(
      'ProseMirror ui-rich-text-engine-content de-document-editor__content',
    );
    expect(rules).toContain('.pm-page { break-after: page; }');
    expect(rules).toMatch(/@page de-sheet-0 \{ size: [\d.]+px [\d.]+px; margin: 0; \}/);
  });

  it("DOCE-PAGINATION-13.4 prints a custom style's values in the content and on every page's header and footer", () => {
    const template: TemplateFile = {
      ...BASE_TEMPLATE,
      styles: { ...BASE_TEMPLATE.styles, custom: { big: { size: '20pt', alignment: 'right' } } },
    };
    const big = (value: string) => paragraph([text(value)], { className: 'big' });
    const regions = { header: [big('Header')], footer: [big('Footer')] };
    const doc = pagesDocument([
      page([big('One')], { ...regions, pageNumber: 1, totalPages: 2 }),
      page([paragraph([text('Two')])], { ...regions, pageNumber: 2, totalPages: 2 }),
    ]);
    const { printed } = bothDrawings(doc, stubEngine(), template);
    const styled = [...printed.querySelectorAll('p[data-custom-style="big"]')];
    expect(styled.map((each) => each.textContent)).toEqual([
      'Header',
      'One',
      'Footer',
      'Header',
      'Footer',
    ]);
    for (const style of styled.map((each) => each.getAttribute('style') ?? '')) {
      expect(style).toContain('--doc-custom-font-size: 20pt');
      expect(style).toContain('--doc-custom-text-align: right');
    }
  });

  it('DOCE-PAGINATION-13.4 puts each section on its sheet, in its scope, with list starts', () => {
    const template: TemplateFile = {
      ...BASE_TEMPLATE,
      sections: [{ name: 'appendix', page: { size: 'A4', orientation: 'landscape' } }],
    };
    const list = node('ordered_list', { order: 4 }, [
      node('list_item', null, [paragraph([text('Fourth')])]),
    ]);
    const doc = node('doc', null, [
      node('page_section', { sectionName: null }, [page([paragraph([text('Body')])])]),
      node('page_section', { sectionName: 'appendix' }, [page([list])]),
    ]);
    const { printed, rules } = bothDrawings(doc, stubEngine(), template);
    const sections = [...printed.querySelectorAll('.pm-section')];
    expect(sections[1]?.getAttribute('style')).toContain('--doc-page-width');
    expect(printed.querySelector('ol')?.getAttribute('style')).toBe('--de-list-start: 3');
    expect(rules).toContain('de-sheet-1');
    expect(rules).toContain(':nth-child(2) { page: de-sheet-1; }');
  });

  it('DOCE-PAGINATION-2.2 marks the blocks at the edges of each page and region, as the pages do', () => {
    const quote = node('blockquote', null, [paragraph([text('Quoted')])]);
    const doc = pagesDocument([
      page([quote, paragraph([text('Middle')]), paragraph([text('Last')])], {
        header: [paragraph([text('Header')])],
      }),
    ]);
    const { printed } = bothDrawings(doc);
    const marked = [...printed.querySelectorAll('[data-edge]')].map(
      (element) => `${element.tagName} ${element.textContent} ${element.getAttribute('data-edge')}`,
    );
    expect(marked).toEqual([
      'P Header start end',
      'BLOCKQUOTE Quoted start',
      'P Quoted start',
      'P Last end',
    ]);
  });
});

describe('drawLayoutPages', () => {
  it('DOCE-PAGINATION-13.6 draws each page on its own as the print draws it', () => {
    const doc = pagesDocument([
      page([paragraph([text('first page text')], { dataId: 'p1' })], { totalPages: 2 }),
      page([paragraph([text('second page')], { dataId: 'p2' })], {
        pageNumber: 2,
        totalPages: 2,
      }),
    ]);
    const layout = pagesLayout(pagesState(doc, stubEngine({ perLine: 6 })));
    if (!layout) throw new Error('no layout');
    const drawing = drawLayoutPages(layout, BASE_TEMPLATE);
    const printed = new DOMParser().parseFromString(
      renderLayoutPrintPage(layout, BASE_TEMPLATE),
      'text/html',
    );
    const [section] = drawing.sections;
    expect(section?.attrs.class).toBe('pm-section');
    expect(section?.pages.map((each) => [each.pos, each.attrs.class])).toEqual([
      [1, 'pm-page'],
      [doc.child(0).child(0).nodeSize + 1, 'pm-page'],
    ]);
    expect(section?.pages.map((each) => each.html())).toEqual(
      [...printed.querySelectorAll('.pm-page')].map((each) => each.innerHTML),
    );
    // Its anchors are the ids its drawn content keeps, known before it is drawn.
    for (const each of section?.pages ?? []) {
      const ids = [
        ...new DOMParser().parseFromString(each.html(), 'text/html').querySelectorAll('[id]'),
      ];
      expect(each.anchors).toEqual(ids.map((element) => element.id));
    }
  });
});
const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');

const line = (from: number, to: number, left = 0): TextLine => ({
  from,
  to,
  width: 10,
  left,
  top: 0,
  height: 20,
  end: 'wrap',
});

const parts = (root: ParentNode) =>
  [...root.querySelectorAll('.doc-caption-text > [class^="de-forced-lines__"]')].map((each) => [
    each.className.replace(' ProseMirror-widget', ''),
    each.innerHTML,
  ]);

const label = (root: ParentNode) => {
  const found = root.querySelector('h1 > .de-forced-lines__label');
  return [found?.getAttribute('aria-hidden'), found?.innerHTML];
};

const numberedParagraphHooks = (root: ParentNode) =>
  [...root.querySelectorAll('p')].map((each) => ({
    label: each.dataset.paragraphNumber,
    continued: each.dataset.paragraphContinued,
    level: each.dataset.paragraphLevel,
    first: each.style.getPropertyValue('--de-first-indent'),
    text: each.style.getPropertyValue('--doc-paragraph-text-indent'),
  }));

describe("the engine's numbers in static pages", () => {
  it('DOCE-PAGINATION-13.7 draws paragraph numbers and measured indents in print and individually drawn pages', () => {
    installFakeCanvas();
    const template = {
      ...BASE_TEMPLATE,
      styles: {
        ...BASE_TEMPLATE.styles,
        paragraph: {
          ...BASE_TEMPLATE.styles?.paragraph,
          numbering: {
            format: '1.1.',
            levels: [{}, { numberIndent: '12pt', textIndent: '30pt' }],
          },
        },
      },
    } satisfies TemplateFile;
    const head = paragraph([text('First part ')], {
      dataId: 'split',
      splitPartIndex: 0,
      paragraphLevel: 2,
    });
    const tail = paragraph([text('and its continuation.')], {
      dataId: 'split',
      splitPartIndex: 1,
      paragraphLevel: 2,
    });
    const next = paragraph([text('Next paragraph.')]);
    const unnumbered = node('blockquote', null, [paragraph([text('Nested paragraph.')])]);
    const doc = pagesDocument([page([head]), page([tail, next, unnumbered])]);
    const engine = createPagesTextEngine({ template });
    try {
      const map = createProjectionMap(doc);
      const canonical = EditorState.create({
        doc: map.canonical,
        plugins: [createParagraphNumbering({ template: () => template })],
      });
      engine.number(canonical.doc);
      const state = pagesState(doc, engine, [
        canonicalDecorations({ canonical: () => canonical, map: () => map }),
        engineNumbers({ engine: () => engine, map: () => map }),
      ]);
      const view = new EditorView(document.createElement('div'), { state, editable: () => false });
      views.push(view);
      const layout = pagesLayout(state);
      if (!layout) throw new Error('no layout');
      const printed = parse(renderLayoutPrintPage(layout, template));
      const viewed = drawLayoutPages(layout, template).sections[0]?.pages[1];
      if (!viewed) throw new Error('no second page');
      const expected = numberedParagraphHooks(view.dom);
      expect(numberedParagraphHooks(printed)).toEqual(expected);
      expect(numberedParagraphHooks(parse(viewed.html()))).toEqual(expected.slice(1));
      expect(expected[0]).toEqual({
        label: '1.1.',
        continued: undefined,
        level: '2',
        first: '16.000px',
        text: '30pt',
      });
      expect(expected[1]).toMatchObject({ label: '1.1.', continued: 'true', first: '40.000px' });
      expect(expected[2]?.label).toBe('2.');
      expect(expected[3]?.label).toBeUndefined();
      const legacy = parse(
        renderLayoutPrintPage({ ...layout, paragraphNumbers: undefined }, template),
      );
      expect(legacy.querySelector('p[data-paragraph-number]')).toBeNull();
      expect(legacy.querySelector('p.de-forced-lines')).not.toBeNull();
    } finally {
      engine.destroy();
      vi.unstubAllGlobals();
    }
  });

  it("DOCE-PAGINATION-13.3 draws a later part's caption and a label in parts as the pages view draws them", () => {
    const later = node('code_caption', { continuedText: 'Listing' });
    const code = node('code_figure', null, [
      later,
      node('code_block', { codeBlockContinued: true }, [text('ee')]),
    ]);
    const label = node('table_caption', null, [text('ff')]);
    const table = node('table_figure', null, [
      label,
      node('table', null, [
        node('table_row', null, [node('table_cell', null, [paragraph([text('gg')])])]),
      ]),
    ]);
    const shown = new Map<Node, DrawnLines>([
      [
        later,
        {
          width: 100,
          lines: [line(0, 8), { ...line(8, 19), end: 'end' }],
          height: 40,
          overhead: 0,
          justify: false,
          text: 'Listing (continued)',
        },
      ],
      [
        label,
        {
          width: 100,
          lines: [line(0, 0), { ...line(0, 2, 4), end: 'end' }],
          height: 40,
          overhead: 0,
          justify: false,
          label: 'Table \n1 - ',
        },
      ],
    ]);
    const engine = stubEngine();
    const own = engine.nestedLines.bind(engine);
    engine.nestedLines = (container, scope) => new Map([...own(container, scope), ...shown]);
    const { view, printed } = bothDrawings(pagesDocument([page([code, table])]), engine);
    expect(parts(printed)).toEqual(parts(view));
    expect(parts(printed)).toEqual([
      ['de-forced-lines__text', 'Listing<span class="de-forced-lines__end"> </span>(continued)'],
      [
        'de-forced-lines__label',
        'Table <br><span class="de-forced-lines__start" style="--de-line-indent: 4.000px;">1 - </span>',
      ],
    ]);
  });

  it('DOCE-PAGINATION-12.4 draws a heading number that holds a reserved cluster as the pages view draws it', () => {
    const heading = node('heading', { level: 1, dataId: 'h1' }, [text('Scope')]);
    const doc = pagesDocument([page([heading])]);
    let at = -1;
    doc.descendants((each, pos) => {
      if (each.type.name === 'heading') at = pos;
    });
    const engine = stubEngine({ headings: new Map([[at, '第1 ']]) });
    const own = engine.lines.bind(engine);
    engine.lines = (block, place) => {
      const table = own(block, place);
      return table && { ...table, label: '第1 ', prefixReserved: [{ from: 0, to: 1, width: 24 }] };
    };
    const { view, printed } = bothDrawings(doc, engine);
    expect(label(printed)).toEqual(label(view));
    expect(label(printed)).toEqual([
      'true',
      '<span class="de-forced-lines__reserved" style="--de-reserved-width: 24.000px;">第</span>1 ',
    ]);
  });

  it('DOCE-PAGINATION-13.7 draws the numbers the engine laid the pages out with', () => {
    const heading = node('heading', { level: 1, dataId: 'h1' }, [text('Scope')]);
    const equation = node('math_display', { dataId: 'eq1' }, [documentSchema.text('a^2')]);
    const doc = pagesDocument([page([heading, equation])]);
    let at = -1;
    doc.descendants((each, pos) => {
      if (each.type.name === 'heading') at = pos;
    });
    const engine = {
      ...stubEngine({ headings: new Map([[at, '4']]) }),
      template: BASE_TEMPLATE,
    };
    const map = createProjectionMap(doc);
    const numbers = engineNumbers({ engine: () => engine, map: () => map });
    const layout = pagesLayout(pagesState(doc, engine, [numbers]));
    if (!layout) throw new Error('no layout');
    expect(layout.numbers.map((each) => [each.pos, each.number, each.heading])).toEqual([
      [at, '4', true],
      [at + heading.nodeSize, '(Eq. 1.1.)', false],
    ]);
    const printed = new DOMParser().parseFromString(
      renderLayoutPrintPage(layout, BASE_TEMPLATE),
      'text/html',
    );
    expect(printed.querySelector('h1')?.getAttribute('data-number')).toBe('4');
    const drawn = printed.querySelector<HTMLElement>('[data-id="eq1"]');
    expect(drawn?.style.getPropertyValue('--de-number')).toBe('"(Eq. 1.1.)"');
  });
});

describe('served faces in static pages', () => {
  it('DOCE-PAGINATION-12.5 DOCE-PAGINATION-13.8 prints the layout in the served faces the engine measured with', () => {
    const bytes = new Uint8Array([0x77, 0x4f, 0x46, 0x46]);
    const fonts = {
      faces: ['Tinos', 'Cousine'].map((family) => ({
        family,
        weight: 400,
        style: 'normal' as const,
        bytes,
      })),
      generics: { serif: 'Tinos' },
    };
    const engine = { ...stubEngine(), fonts: () => fonts };
    const doc = pagesDocument([page([paragraph([text('Served')], { dataId: 'p1' })])], 'notes');
    const layout = pagesLayout(pagesState(doc, engine));
    if (!layout) throw new Error('no layout');
    expect(layout.fonts).toBe(fonts);
    const styles = BASE_TEMPLATE.styles ?? {};
    const serif: TemplateFile = {
      ...BASE_TEMPLATE,
      styles: {
        ...styles,
        paragraph: { ...styles.paragraph, font: 'Serif, Unserved Middle, Cousine' },
        heading1: { ...styles.heading1, font: 'Unserved Heading' },
      },
      sections: [{ name: 'notes', styles: { paragraph: { font: 'Unserved Notes' } } }],
    };
    const printed = new DOMParser().parseFromString(
      renderLayoutPrintPage(layout, serif),
      'text/html',
    );
    const rules = printed.head.textContent;
    expect(rules).toContain(
      `@font-face { font-family: "Tinos"; src: url(data:font/woff;base64,${btoa('wOFF')});`,
    );
    expect(rules).toContain('--doc-paragraph-font-family: Tinos, Cousine');
    expect(rules).toContain('--doc-heading-1-font-family: Tinos');
    expect(rules).not.toContain('Unserved Heading');
    const section = printed.querySelector<HTMLElement>('.pm-section');
    expect(section?.style.getPropertyValue('--doc-paragraph-font-family')).toBe('Tinos');
  });

  it('DOCE-PAGINATION-13.8 holds no faces when the host serves none', () => {
    const doc = pagesDocument([page([paragraph([text('Plain')], { dataId: 'p1' })])]);
    const layout = pagesLayout(pagesState(doc, stubEngine()));
    expect(layout?.fonts).toBeNull();
    expect(layout && renderLayoutPrintPage(layout, BASE_TEMPLATE)).not.toContain('@font-face');
  });
});
const marker = (id: string) => node('footnote_reference', { footnoteId: id });

// Two pages as a table's repeated header row draws them: a note cited before the table on the first
// page, and the header's note cited on both, its entry on each page.
function repeatedHeaderNotes() {
  const entry = (id: string) => node('footnote_entry', { footnoteId: id }, [text(`Note ${id}.`)]);
  const notesPage = (blocks: Node[], ids: string[], pageNumber: number) =>
    node('page', null, [
      node('page_header', { pageNumber, totalPages: 2 }, []),
      node('page_content', null, blocks),
      node('page_footnotes', null, ids.map(entry)),
      node('page_footer', { pageNumber, totalPages: 2 }, []),
    ]);
  return pagesDocument([
    notesPage(
      [
        paragraph([text('Before'), marker('before')], { dataId: 'p1' }),
        paragraph([text('Header'), marker('head')], { dataId: 'h1' }),
      ],
      ['before', 'head'],
      1,
    ),
    notesPage([paragraph([text('Header'), marker('head')], { dataId: 'h1' })], ['head'], 2),
  ]);
}
const drawnNotes = (footnoteNumbering: 'document' | 'page') => {
  const layout = pagesLayout(pagesState(repeatedHeaderNotes(), stubEngine()), {
    footnoteNumbering,
  });
  if (!layout) throw new Error('no layout');
  const printed = new DOMParser().parseFromString(
    renderLayoutPrintPage(layout, BASE_TEMPLATE),
    'text/html',
  );
  return [...printed.querySelectorAll('.pm-page')].map((sheet) => ({
    markers: [...sheet.querySelectorAll('sup.footnote-reference')].map((each) => ({
      number: each.textContent,
      id: each.id,
      href: each.querySelector('a')?.getAttribute('href'),
    })),
    entries: [...sheet.querySelectorAll('.pm-footnote-entry')].map((each) => ({
      number: each.querySelector('.pm-footnote-entry-number')?.textContent,
      id: each.id,
      href: each.querySelector('.pm-footnote-entry-number > a')?.getAttribute('href'),
    })),
  }));
};

const notes = (anchors: readonly string[] = []) => anchors.filter((id) => id.startsWith('fn'));

describe('footnotes drawn on more than one page', () => {
  it.each([
    ['final', 'deletion'],
    ['original', 'insertion'],
  ] as const)(
    'DOCE-PAGINATION-13.11 links the first visible citation in %s markup',
    (markup, suggestion) => {
      const hidden = marker('note').mark([documentSchema.mark(suggestion, { dataId: 'change' })]);
      const entry = node('footnote_entry', { footnoteId: 'note' }, [text('Note text.')]);
      const doc = pagesDocument([
        page([paragraph([text('Earlier '), hidden])]),
        page([paragraph([hidden, text('Visible '), marker('note')])], { footnotes: [entry] }),
        page([paragraph([text('Repeated '), marker('note')])]),
      ]);
      const layout = pagesLayout(pagesState(doc, stubEngine()), { markup });
      if (!layout) throw new Error('no layout');
      const printed = parse(renderLayoutPrintPage(layout, BASE_TEMPLATE));
      const links = [...printed.querySelectorAll('sup.footnote-reference')].map((node) => [
        node.id,
        node.querySelector('a')?.getAttribute('href'),
      ]);
      expect(links).toEqual([
        ['fnref-note', '#fn-note'],
        ['fnref-note~2', '#fn-note'],
      ]);
      expect(printed.querySelector('#fn-note a')?.getAttribute('href')).toBe('#fnref-note');
      expect(
        drawLayoutPages(layout, BASE_TEMPLATE).sections[0]?.pages.map((page) => page.anchors),
      ).toEqual([[], ['fnref-note', 'fn-note'], ['fnref-note~2']]);
    },
  );

  it('DOCE-PAGINATION-13.11 numbers a repeated header’s note by the page each occurrence is on', () => {
    const [first, second] = drawnNotes('page');
    expect(first?.markers.map((each) => each.number)).toEqual(['1', '2']);
    expect(first?.entries.map((each) => each.number)).toEqual(['1', '2']);
    expect(second?.markers.map((each) => each.number)).toEqual(['1']);
    expect(second?.entries.map((each) => each.number)).toEqual(['1']);
  });

  it('DOCE-PAGINATION-7.2 draws a number counted on its page in a box of one digit, as the pages do', () => {
    const layout = pagesLayout(pagesState(repeatedHeaderNotes(), stubEngine()), {
      footnoteNumbering: 'page',
    });
    if (!layout) throw new Error('no layout');
    const printed = new DOMParser().parseFromString(
      renderLayoutPrintPage(layout, BASE_TEMPLATE),
      'text/html',
    );
    const boxes = [...printed.querySelectorAll('.de-forced-lines__digits[data-digits="1"]')];
    // Two markers and two entries on the first page, one of each on the second.
    expect(boxes.map((box) => box.textContent)).toEqual(['1', '2', '1', '2', '1', '1']);
    const throughDocument = drawnNotes('document');
    expect(throughDocument[0]?.markers.map((each) => each.number)).toEqual(['1', '2']);
    const plain = pagesLayout(pagesState(repeatedHeaderNotes(), stubEngine()));
    if (!plain) throw new Error('no layout');
    expect(renderLayoutPrintPage(plain, BASE_TEMPLATE)).not.toContain('de-forced-lines__digits');
  });

  it('DOCE-PAGINATION-13.11 links each page’s marker to that page’s entry and back', () => {
    for (const numbering of ['document', 'page'] as const) {
      const [first, second] = drawnNotes(numbering);
      expect(first?.markers[1]).toMatchObject({ id: 'fnref-head', href: '#fn-head' });
      expect(first?.entries[1]).toMatchObject({ id: 'fn-head', href: '#fnref-head' });
      expect(second?.markers[0]).toMatchObject({ id: 'fnref-head~2', href: '#fn-head~2' });
      expect(second?.entries[0]).toMatchObject({ id: 'fn-head~2', href: '#fnref-head~2' });
    }
    // Through the document, the header's note keeps its number on every page.
    expect(drawnNotes('document')[1]?.markers[0]?.number).toBe('2');
  });

  it('DOCE-PAGINATION-13.11 names each page’s own footnote anchors for the viewer', () => {
    const layout = pagesLayout(pagesState(repeatedHeaderNotes(), stubEngine()), {
      footnoteNumbering: 'page',
    });
    if (!layout) throw new Error('no layout');
    const [section] = drawLayoutPages(layout, BASE_TEMPLATE).sections;
    expect(notes(section?.pages[0]?.anchors)).toEqual([
      'fnref-before',
      'fnref-head',
      'fn-before',
      'fn-head',
    ]);
    expect(notes(section?.pages[1]?.anchors)).toEqual(['fnref-head~2', 'fn-head~2']);
    // Named before a page is drawn, and the ids its drawing then holds (DOCE-PAGINATION-13.6).
    for (const each of section?.pages ?? []) {
      const ids = [
        ...new DOMParser().parseFromString(each.html(), 'text/html').querySelectorAll('[id]'),
      ];
      expect(each.anchors).toEqual(ids.map((element) => element.id));
    }
  });
});
// A drawn list's elements with their hooks and text, links taken out.
const shape = (list: Element | null) =>
  [...(list?.querySelectorAll('*') ?? [])].flatMap((element) =>
    element.tagName !== 'A' || element.hasAttribute('target')
      ? [
          {
            tag: element.tagName,
            className: element.className,
            level: element.getAttribute('data-level'),
            target: element.getAttribute('data-target'),
            style: element.getAttribute('style'),
            text: element.textContent,
          },
        ]
      : [],
  );

const contentsHeading = (id: string, value: string) =>
  node('heading', { level: 1, dataId: id }, [text(value)]);

// A list of contents before two headings, the pages laid out with the contents plugin, and the
// contents engine lines the engine gives.
function contentsPages(drawn: ContentsDrawn | null) {
  const doc = pagesDocument([
    page([node('toc_block', { tocType: 'toc', dataId: 'list' }), contentsHeading('h1', 'Scope')]),
    page([contentsHeading('h2', 'Results of the survey')]),
  ]);
  const engine = { ...stubEngine(), contentsDrawn: () => drawn };
  const state = pagesState(doc, engine, [createContents({ template: () => BASE_TEMPLATE })]);
  const view = new EditorView(document.createElement('div'), { state, editable: () => false });
  views.push(view);
  const layout = pagesLayout(state, {
    contentsOf: (list, decorations) => printedContents(state, list, decorations),
  });
  if (!layout) throw new Error('no layout');
  return { view: view.dom, layout };
}

describe('lists of contents drawn from the layout', () => {
  it('DOCE-PAGINATION-13.14 holds each list with its rows and the lines the engine laid them on', () => {
    const drawn: ContentsDrawn = { pageWidths: [24], rows: [[0], [0, 8]], title: [0] };
    const { layout } = contentsPages(drawn);
    expect(layout.contents).toHaveLength(1);
    const [list] = layout.contents ?? [];
    expect(list?.type).toBe('toc');
    expect(list?.drawn).toEqual(drawn);
    expect(list?.rows.entries.map(({ text: shown, target }) => [shown, target])).toEqual([
      ['Scope', 'h1'],
      ['Results of the survey', 'h2'],
    ]);
    expect(isJsonValue(layout)).toBe(true);
  });

  it('DOCE-PAGINATION-13.14 prints and views each list as the pages view draws it, its rows linked', () => {
    const drawn: ContentsDrawn = { pageWidths: [24], rows: [[0], [0, 8]], title: [0] };
    const { view, layout } = contentsPages(drawn);
    const printed = parse(renderLayoutPrintPage(layout, BASE_TEMPLATE));
    const list = printed.querySelector('.de-contents');
    expect(list?.getAttribute('data-contents-type')).toBe('toc');
    expect(shape(list)).toEqual(shape(view.querySelector('.de-contents')));
    expect(list?.querySelector('.de-contents__text')?.getAttribute('data-engine-lines')).toBe(
      'true',
    );
    // Each row's number, text and page link to the heading it names.
    const links = [...(list?.querySelectorAll('a[data-print-link="contents"]') ?? [])];
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '#h1',
      '#h1',
      '#h1',
      '#h2',
      '#h2',
      '#h2',
    ]);
    expect(printed.getElementById('h2')?.tagName).toBe('H1');
    // The viewer draws the page from the same drawing.
    const [first] = drawLayoutPages(layout, BASE_TEMPLATE).sections[0]?.pages ?? [];
    expect(shape(parse(first?.html() ?? '').querySelector('.de-contents'))).toEqual(shape(list));
  });

  it('DOCE-PAGINATION-13.14 draws an older layout without lists as empty lists', () => {
    const { layout } = contentsPages(null);
    const { contents: _, ...older } = layout;
    const printed = parse(renderLayoutPrintPage(older, BASE_TEMPLATE));
    expect(printed.querySelector('.de-contents')).toBeNull();
    expect(printed.querySelector('.toc-block')?.textContent).toBe('');
  });
});

it('DOCE-PAGINATION-10.4 draws the nested figure at its fitted height in the editor and print', () => {
  const figure = node('figure', { dataId: 'f', width: 300, height: 1200, src: 'image.png' }, [
    node('figure_caption', null, [text('A caption')]),
  ]);
  const doc = pagesDocument([page([node('blockquote', null, [figure])])]);
  const original = pagesState(doc, stubEngine(), [createBlockEdges()]);
  const metrics = [
    {
      available: 90,
      used: 90,
      stacked: 90,
      blocks: [90],
      tops: [0],
      header: 10,
      footer: 0,
      footnotes: 0,
      fittedFigures: [{ id: 'f', height: 90 }],
    },
  ];
  const state = original.apply(
    markLayout(original.tr, { metrics, stats: createPaginationCounter(() => 0).stats() }),
  );
  const view = new EditorView(document.createElement('div'), { state });
  views.push(view);
  const layout = pagesLayout(state);
  if (!layout) throw new Error('Missing pages layout');
  const print = new DOMParser().parseFromString(
    renderLayoutPrintPage(layout, BASE_TEMPLATE),
    'text/html',
  );
  for (const drawing of [view.dom, print]) {
    const picture = drawing.querySelector('figure');
    expect(picture?.style.getPropertyValue('--de-figure-room')).toBe('90px');
    expect(picture?.getAttribute('data-figure-height')).toBe('1200');
  }
});
