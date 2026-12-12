import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { node, page, pagesDocument, pagesState, stubEngine } from '../../test/pages-fixtures.js';
import { rectList } from '../../test/rect-lists.js';
import { readDocumentFile } from '../model/index.js';
import { checkDraws, findPageOverflow, findWrappedLines } from './layout-validation.js';

const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });

function mount(texts: readonly string[]) {
  const { doc } = readDocumentFile(
    { formatVersion: 1, sections: [{ content: texts.map(paragraph) }] },
    documentSchema,
  );
  return new EditorView(document.createElement('div'), { state: EditorState.create({ doc }) });
}

const hidden = (element: Element) => element.classList.contains('pm-page-header');

// Draws each page 400 pixels tall from `top`, its last paragraph's foot `foot` below that, and its
// header without a box, as an empty region hidden by its styles is.
function drawPages(foot: number, top = 0) {
  const rect = (element: HTMLElement) => {
    if (hidden(element)) return new DOMRect();
    if (element.classList.contains('pm-page')) return new DOMRect(0, top, 300, 400);
    const last = element.tagName === 'P' && !element.nextElementSibling;
    return new DOMRect(0, top, 300, last ? foot : 100);
  };
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    return rect(this);
  });
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (
    this: HTMLElement,
  ) {
    return hidden(this) ? rectList() : rectList(rect(this));
  });
}

describe('layout validation', () => {
  it('DOCE-PAGINATION-5.9 finds a page whose content reaches below its bottom', () => {
    const view = mount(['One', 'Two']);
    drawPages(450);
    expect(findPageOverflow(view)).toEqual([{ index: 0, by: 50 }]);
    expect(findPageOverflow(view, { scale: 2 })).toEqual([{ index: 0, by: 25 }]);
    drawPages(400);
    expect(findPageOverflow(view)).toEqual([]);
    view.destroy();
  });

  it('DOCE-PAGINATION-5.9 measures the padded content box in unscaled pixels at half zoom', () => {
    const view = mount(['One', 'Two']);
    document.body.append(view.dom);
    const sheet = view.dom.querySelector<HTMLElement>('.pm-page');
    if (!sheet) throw new Error('Missing page');
    sheet.style.paddingBottom = '78px';
    sheet.style.borderBottom = '2px solid';
    Object.defineProperty(sheet, 'offsetHeight', { value: 800 });
    drawPages(360);
    expect(findPageOverflow(view, { scale: 0.5 })).toEqual([]);
    expect(findPageOverflow(view)).toEqual([]);
    drawPages(365);
    expect(findPageOverflow(view)).toEqual([{ index: 0, by: 10 }]);
    view.destroy();
  });

  it('DOCE-PAGINATION-5.9 reads a page scrolled above the viewport, past regions drawn without a box', () => {
    const view = mount(['One', 'Two']);
    drawPages(400, -5000);
    expect(findPageOverflow(view)).toEqual([]);
    drawPages(430, -5000);
    expect(findPageOverflow(view)).toEqual([{ index: 0, by: 30 }]);
    view.destroy();
  });

  it('DOCE-PAGINATION-5.9 leaves out a page that holds a single block', () => {
    const view = mount(['Only']);
    drawPages(900);
    expect(findPageOverflow(view)).toEqual([]);
    view.destroy();
  });
});
const pageOf = (element: HTMLElement) => element.closest('.pm-page');

const pageRect = (element: HTMLElement) => {
  const sheet = pageOf(element);
  const all = [...element.ownerDocument.querySelectorAll('.pm-page')];
  const top = sheet ? all.indexOf(sheet) * 5000 : 0;
  if (element.classList.contains('pm-page')) return new DOMRect(0, top, 300, 400);
  const last = element.tagName === 'P' && !element.nextElementSibling;
  return new DOMRect(0, top, 300, last ? 450 : 100);
};

// Pages one under another, 5,000 pixels apart, each 400 tall with its last block 450 below its top.
function drawPagesApart() {
  const read: Element[] = [];
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    if (!this.classList.contains('pm-page')) read.push(this);
    return pageRect(this);
  });
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (
    this: HTMLElement,
  ) {
    read.push(this);
    return rectList(pageRect(this));
  });
  return read;
}

const counted = (view: EditorView) => {
  const counts: number[] = [];
  checkDraws({ overflow: () => true, count: (pages) => counts.push(pages) }).drawn(view, null);
  return counts;
};

const twoBlocks = (name: string) =>
  page([
    node('paragraph', null, [documentSchema.text(`${name} one`)]),
    node('paragraph', null, [documentSchema.text(`${name} two`)]),
  ]);

describe('checkDraws', () => {
  it('DOCE-PAGINATION-11.6 reads only the pages near the frame until the pages near the screen are known', () => {
    const doc = pagesDocument([twoBlocks('a'), twoBlocks('b'), twoBlocks('c')]);
    for (const engine of [null, stubEngine()]) {
      const host = document.createElement('div');
      document.body.append(host);
      const view = new EditorView(host, { state: pagesState(doc, engine) });
      const read = drawPagesApart();
      // Only the first page is within half a screen of the window: what the others hold is not read,
      // which would lay them out.
      expect(counted(view)).toEqual([1]);
      const sheets = [...host.querySelectorAll('.pm-page')];
      expect(read.filter((element) => element.closest('.pm-page') !== sheets[0])).toEqual([]);
      view.destroy();
      host.remove();
      vi.restoreAllMocks();
    }
  });
});

const lineBreak = (top: number) => {
  const element = document.createElement('br');
  element.getClientRects = () => rectList(new DOMRect(50, top, 0, 16));
  return element;
};

const atom = (top: number, height: number) => {
  const element = document.createElement('span');
  element.contentEditable = 'false';
  element.getClientRects = () => rectList(new DOMRect(60, top, 120, height));
  const part = document.createElement('span');
  part.getClientRects = () => rectList(new DOMRect(60, 0, 10, 8));
  element.append(part);
  return element;
};

const forced = (id: string, lines: number) => {
  const block = document.createElement('p');
  block.className = 'de-forced-lines';
  block.dataset.id = id;
  block.dataset.lines = String(lines);
  block.textContent = 'text';
  return block;
};

// A numbered heading drawn on forced lines, `lines` of them 30 pixels tall.
const numbered = (id: string, number: string, lines: number) => {
  const block = forced(id, lines);
  const heading = document.createElement('h2');
  heading.className = block.className;
  Object.assign(heading.dataset, block.dataset, { number });
  heading.textContent = block.textContent;
  heading.getBoundingClientRect = () => new DOMRect(0, 0, 300, 30 * lines);
  return heading;
};

// Draws every range's boxes on lines 20 pixels apart, `lines` of them.
function drawLines(lines: number) {
  const boxes = Array.from({ length: lines }, (_, line) => new DOMRect(0, line * 20, 100, 18));
  // The test DOM draws nothing, so its ranges have no boxes to spy on.
  Object.assign(Range.prototype, { getClientRects: () => boxes });
}

describe('findWrappedLines', () => {
  it('DOCE-PAGINATION-11.4 finds each forced block the browser drew on other lines than computed', () => {
    drawLines(2);
    const root = document.createElement('div');
    root.append(forced('kept', 2), forced('wrapped', 1));
    expect(findWrappedLines(root)).toEqual([{ elementId: 'wrapped', computed: 1, drawn: 2 }]);
  });

  it('DOCE-PAGINATION-11.4 counts an inline atom taller than its text on the text line', () => {
    // The text's box, then a signature drawn from above the text's top to the line's bottom, and
    // typeset math whose parts lie above and below the text, read only by the atom's own box.
    const text = new DOMRect(0, 47, 50, 16);
    Object.assign(Range.prototype, {
      getClientRects(this: Range) {
        // The whole block's range holds every box inside it, the atoms' parts too.
        if (this.startContainer.nodeType === 3) return [text];
        return [text, new DOMRect(60, 0, 10, 8), new DOMRect(60, 0, 120, 65)];
      },
    });
    const block = forced('signed', 1);
    block.textContent = 'Signed: ';
    block.append(atom(0, 65), atom(44, 22));
    const root = document.createElement('div');
    root.append(block);
    expect(findWrappedLines(root)).toEqual([]);
  });

  it("DOCE-PAGINATION-11.4 leaves out what is drawn beside the lines, such as linked code's caption line", () => {
    drawLines(1);
    const block = forced('linked', 1);
    const caption = document.createElement('span');
    caption.style.display = 'block';
    caption.contentEditable = 'false';
    caption.getClientRects = () => rectList(new DOMRect(0, -30, 100, 18));
    block.prepend(caption);
    const root = document.createElement('div');
    root.append(block);
    document.body.append(root);
    expect(findWrappedLines(root)).toEqual([]);
    root.remove();
  });

  it('DOCE-PAGINATION-11.4 counts a line that holds only a hard break', () => {
    // Two lines of text with an empty line between them, drawn by the second of two breaks.
    const tops = [0, 20, 40];
    Object.assign(Range.prototype, {
      getClientRects(this: Range) {
        const at = this.startContainer.textContent === 'after' ? 2 : 0;
        return [new DOMRect(0, tops[at], 50, 16)];
      },
    });
    const block = forced('breaks', 3);
    block.textContent = 'before';
    block.append(lineBreak(0), lineBreak(20), 'after');
    const root = document.createElement('div');
    root.append(block);
    expect(findWrappedLines(root)).toEqual([]);
  });

  it('DOCE-PAGINATION-11.4 reads the hard break ending a line drawn moved in by its indent on that line', () => {
    // A right-aligned line holding a tab is drawn moved in by 60 pixels, raised text on it; its
    // break is not moved, so it is drawn 60 pixels before the line's end, where the line would be.
    const boxes = new Map([
      ['tab\tbed ', new DOMRect(60, 0, 40, 16)],
      ['raised', new DOMRect(100, -4, 40, 12)],
      ['after', new DOMRect(0, 20, 50, 16)],
    ]);
    Object.assign(Range.prototype, {
      getClientRects(this: Range) {
        return [boxes.get(this.startContainer.textContent ?? '') ?? new DOMRect(0, 0, 0, 0)];
      },
    });
    const block = forced('moved', 2);
    const shifted = document.createElement('span');
    shifted.className = 'de-forced-lines__shifted';
    shifted.style.setProperty('--de-line-indent', '60px');
    const sup = document.createElement('sup');
    sup.textContent = 'raised';
    shifted.append('tab\tbed ', sup);
    const end = lineBreak(0);
    end.getClientRects = () => rectList(new DOMRect(80, 0, 0, 16));
    block.replaceChildren(shifted, end, 'after');
    const root = document.createElement('div');
    root.append(block);
    expect(findWrappedLines(root)).toEqual([]);
  });

  it('DOCE-PAGINATION-11.4 counts a superscript followed by a subscript on one row, at a line start too', () => {
    // `x` with a superscript then a subscript that barely overlap, starting a line, then the text
    // after them, then the next line.
    const boxes = [
      new DOMRect(0, 0, 6, 10),
      new DOMRect(6, 8, 6, 10),
      new DOMRect(12, 2, 50, 16),
      new DOMRect(0, 24, 50, 16),
    ];
    Object.assign(Range.prototype, { getClientRects: () => boxes });
    const root = document.createElement('div');
    root.append(forced('scripts', 2));
    expect(findWrappedLines(root)).toEqual([]);
  });

  it('DOCE-PAGINATION-11.4 starts a row at a line that starts further on than the line before it ends', () => {
    // A short first line ended by a hard break, then a line that starts further on than it ends.
    const boxes = [new DOMRect(0, 0, 20, 16), new DOMRect(60, 22, 40, 16)];
    Object.assign(Range.prototype, { getClientRects: () => boxes });
    const root = document.createElement('div');
    root.append(forced('aligned', 2));
    expect(findWrappedLines(root)).toEqual([]);
  });

  it('DOCE-PAGINATION-11.4 counts a subscript, a superscript and inline code on their line at 90 percent', () => {
    // The boxes Chromium draws a one-line paragraph with H<sub>2</sub>O, m<sup>2</sup> and
    // <code>npm test</code> in at a zoom of 90 percent, then the next line's text.
    const boxes = [
      new DOMRect(350.9, 339.27, 56.1, 15),
      new DOMRect(406.9, 345.91, 5.5, 12),
      new DOMRect(412.4, 339.27, 112.1, 15),
      new DOMRect(524.5, 336.88, 5.5, 12),
      new DOMRect(557.8, 344.27, 48.6, 10),
      new DOMRect(606.4, 339.27, 50.9, 15),
    ];
    Object.assign(Range.prototype, { getClientRects: () => boxes });
    const root = document.createElement('div');
    root.append(forced('marks', 1));
    expect(findWrappedLines(root)).toEqual([]);
    boxes.push(new DOMRect(350.9, 357.7, 80, 15));
    expect(findWrappedLines(root)).toEqual([{ elementId: 'marks', computed: 1, drawn: 2 }]);
  });

  it('DOCE-PAGINATION-11.4 starts a row at a one-glyph line drawn under the last glyph of the line before it', () => {
    // The boxes Chromium draws a narrow cell's `ry/long/path` and `?` lines in, the second
    // aligned to the end: glyphs taller than the lines overlap the row above, and the `?` starts
    // inside the `h` above it, further on than that line starts.
    const boxes = [
      new DOMRect(6.14, 166, 81.88, 21),
      new DOMRect(88.02, 166, 9.32, 21),
      new DOMRect(89.13, 184.7, 8.28, 21),
    ];
    Object.assign(Range.prototype, { getClientRects: () => boxes });
    const root = document.createElement('div');
    root.append(forced('cell', 2));
    expect(findWrappedLines(root)).toEqual([]);
    root.firstElementChild?.setAttribute('data-lines', '1');
    expect(findWrappedLines(root)).toEqual([{ elementId: 'cell', computed: 1, drawn: 2 }]);
  });

  it('DOCE-PAGINATION-11.4 counts the first line of a heading whose number stands alone on it', () => {
    const style = document.createElement('style');
    style.textContent =
      'h2.de-forced-lines { line-height: 30px; font-size: 20px } h2[data-number]::before { content: attr(data-number) }';
    document.head.append(style);
    // A long word that does not fit beside the number starts on the second line, 30 pixels down,
    // then wraps once more; a subscript alone on the first line starts lower, but on its line.
    const tops = [33.5, 63.5];
    Object.assign(Range.prototype, {
      getClientRects: () => tops.map((top) => new DOMRect(0, top, 300, 23)),
    });
    const root = document.createElement('div');
    root.append(numbered('alone', '3.1 ', 3));
    document.body.append(root);
    expect(findWrappedLines(root)).toEqual([]);
    // At a zoom of 50 percent the boxes are drawn at half their size, the styles' lengths kept.
    tops.splice(0, 2, 16.75, 31.75);
    const zoomed = numbered('zoomed', '3.1 ', 3);
    zoomed.getBoundingClientRect = () => new DOMRect(0, 0, 150, 45);
    Object.defineProperty(zoomed, 'offsetHeight', { value: 90 });
    root.replaceChildren(zoomed);
    expect(findWrappedLines(root)).toEqual([]);
    tops.splice(0, 2, 6);
    root.replaceChildren(numbered('lowered', '1. ', 1));
    expect(findWrappedLines(root)).toEqual([]);
    root.remove();
    style.remove();
  });

  it('DOCE-PAGINATION-11.4 reads no row from the empty widget that ends a line after an inline node', () => {
    // At a zoom of 50 percent: an image alone on its line, the empty widget after it drawn lower,
    // reaching into the next line, and that line's text starting just before the widget.
    const text = new DOMRect(27.69, 220.59, 21, 10);
    Object.assign(Range.prototype, { getClientRects: () => [text] });
    const image = document.createElement('img');
    image.contentEditable = 'false';
    image.getClientRects = () => rectList(new DOMRect(0, 196.77, 29, 21.5));
    const widget = document.createElement('span');
    widget.contentEditable = 'false';
    widget.getClientRects = () => rectList(new DOMRect(29, 211.27, 0, 10));
    const block = forced('image', 2);
    block.replaceChildren(image, widget, '$9.99');
    const root = document.createElement('div');
    root.append(block);
    document.body.append(root);
    expect(findWrappedLines(root)).toEqual([]);
    root.remove();
  });

  it('DOCE-PAGINATION-11.4 counts a short code row before a row that starts at the same edge', () => {
    const boxes = [new DOMRect(0, 0, 9.6, 18), new DOMRect(0, 16.8, 76.8, 18)];
    Object.assign(Range.prototype, { getClientRects: () => boxes });
    const root = document.createElement('div');
    root.append(forced('code-rows', 1));
    expect(findWrappedLines(root)).toEqual([{ elementId: 'code-rows', computed: 1, drawn: 2 }]);
  });

  it('DOCE-PAGINATION-11.4 counts an empty code line whose row overlaps the next', () => {
    // The boxes Chromium draws a code block in that starts with an empty line, at 100 percent:
    // Courier New's 22 pixel box on rows 21.47 pixels apart. The empty line's line feed has no
    // width; the line after it, and that line's own line feed at its end, follow.
    const boxes = [
      new DOMRect(326.73, 379.38, 0, 22),
      new DOMRect(326.73, 400.84, 302.28, 22),
      new DOMRect(629.01, 400.84, 0, 22),
      new DOMRect(326.73, 422.31, 403.05, 22),
    ];
    Object.assign(Range.prototype, { getClientRects: () => boxes });
    const root = document.createElement('div');
    root.append(forced('empty-code-line', 3));
    expect(findWrappedLines(root)).toEqual([]);
  });
});
