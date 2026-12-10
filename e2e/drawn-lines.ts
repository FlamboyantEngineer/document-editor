// Reading the lines the editor draws (DOCE-LABS-8): each text block's characters grouped by the line
// box the browser drew them on, page by page. The reader knows nothing of how lines are forced: it
// takes a block's own text, leaves out what the writer cannot edit (atoms and widgets drawn beside
// the text) but for the box an inline atom takes on its line, and starts a line where a character or
// an atom goes back before the box drawn before it and down, or lies wholly below the line.

import type { Page } from '@playwright/test';

/** A text block fragment to read, by its element id and split part, on a page counted from 0. */
export interface BlockAt {
  readonly page: number;
  readonly elementId: string;
  readonly part: number;
  /** A header's, footer's or footnote area's block, which has no element id: its region and its index in it. */
  readonly region?:
    { readonly name: 'header' | 'footer' | 'footnotes'; readonly index: number } | undefined;
  /** A caption without an element id: the object it captions, whose holder draws it. */
  readonly captionOf?: { readonly elementId: string; readonly part: number } | undefined;
}

/** What one block fragment draws: the text of each of its lines, or null when it is not drawn. */
export type DrawnLines = readonly string[] | null;

/** What the pages draw: how many pages, and the forced blocks each page shows. */
export interface DrawnPages {
  readonly pages: number;
  /** Each page's forced blocks, as `elementId#part`. */
  readonly forced: readonly (readonly string[])[];
}

/**
 * Where the pages are read: the editor's (by default), the read-only viewer's, a print's, or those
 * inside the elements a selector names, such as one editor of several on the page.
 */
export type PagesIn = 'editor' | 'viewer' | 'print' | { readonly within: string };

// The pages of the editor's view, or of the viewer, whose content element is its root's child, or
// of a print document, which holds nothing else.
const PAGES = {
  editor: ':not(.de-document-viewer) > .de-document-editor__content .pm-page',
  viewer: '.de-document-viewer > .de-document-editor__content .pm-page',
  print: '.pm-page',
} as const;

const pagesSelector = (pagesIn: PagesIn) =>
  pagesIn === 'editor' || pagesIn === 'viewer' || pagesIn === 'print'
    ? PAGES[pagesIn]
    : `${pagesIn.within} ${PAGES.editor}`;

/** Draws on the page: the pages and the forced blocks they show, by `forcedSelector`. */
export function readDrawnPages(
  page: Page,
  forcedSelector: string,
  pagesIn: PagesIn = 'editor',
): Promise<DrawnPages> {
  return page.evaluate(
    ([selector, pagesSelector]) => {
      const pages = [...document.querySelectorAll(pagesSelector)];
      return {
        pages: pages.length,
        forced: pages.map((each) =>
          [...each.querySelectorAll(selector)].map(
            (block) =>
              `${block.getAttribute('data-id') ?? ''}#${block.getAttribute('data-split-part-index') ?? '0'}`,
          ),
        ),
      };
    },
    [forcedSelector, pagesSelector(pagesIn)] as const,
  );
}

/** The drawn lines of each block, in the order asked. It runs in the page. */
export function readDrawnLines(
  page: Page,
  blocks: readonly BlockAt[],
  pagesIn: PagesIn = 'editor',
): Promise<DrawnLines[]> {
  return page.evaluate(
    ([asked, pagesSelector]) => {
      const pages = [...document.querySelectorAll(pagesSelector)];
      const range = document.createRange();
      const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
      // Not editable but read as text: a footnote marker's number and a variable's value.
      const ATOM_TEXT =
        '.ProseMirror-widget, .footnote-reference, [data-footnote-reference], [data-template-variable]';
      // Drawn beside the text, with whatever they hold: widgets, code's gutter, linked code's
      // caption line and a footnote entry's number.
      const BESIDE_ATOMS =
        '.ProseMirror-widget, .de-code-gutter, .doc-linked-code-caption-line, .pm-footnote-entry-number';
      // A grapheme's box, or a hard break's, which an empty line has though it holds no text.
      const boxOf = (node: Node, index: number, length: number) => {
        if (node.nodeType === Node.TEXT_NODE) {
          range.setStart(node, index);
          range.setEnd(node, index + length);
        } else range.selectNode(node);
        return [...range.getClientRects()].find((each) => each.height > 0);
      };
      const find = (at: (typeof asked)[number]) => {
        if (at.region) {
          const area = pages[at.page]?.querySelector(`.pm-page-${at.region.name}`);
          // A table's or code's caption line is one of a region's blocks, before or after its object.
          const blocks = area?.querySelectorAll(
            ':is(p, h1, h2, h3, h4, h5, h6, pre, .doc-caption-line)',
          );
          return blocks?.[at.region.index];
        }
        const of = (elementId: string, part: number) =>
          [
            ...(pages[at.page]?.querySelectorAll(`[data-id="${CSS.escape(elementId)}"]`) ?? []),
          ].find((element) => Number(element.getAttribute('data-split-part-index') ?? 0) === part);
        if (at.captionOf) {
          const object = of(at.captionOf.elementId, at.captionOf.part);
          return object?.parentElement?.querySelector(':scope > .doc-caption-line') ?? undefined;
        }
        return of(at.elementId, at.part);
      };
      return asked.map((at) => {
        const block = find(at);
        if (!block) return null;
        // One read of the whole block first, discarded: under load the first rect read after a
        // layout can be the block's place before it, a row above every later read.
        range.selectNodeContents(block);
        range.getClientRects();
        const lines: string[] = [];
        let line = '';
        // A box's start and end along the line, the start edge first.
        const rtl = getComputedStyle(block).direction === 'rtl';
        const startOf = (rect: DOMRect) => (rtl ? -rect.right : rect.left);
        const endOf = (rect: DOMRect) => (rtl ? -rect.left : rect.right);
        // The line being read, from its highest top to its lowest bottom, and the box drawn last.
        let row: { top: number; bottom: number } | null = null;
        // The first line's row, once read.
        const firstRows: { top: number; bottom: number }[] = [];
        let last: DOMRect | null = null;
        type BoxKind = 'text' | 'atom' | 'break';
        let lastKind: BoxKind = 'text';
        // How far the box drawn last was moved in with a line holding a tab (de-forced-lines__shifted).
        let lastMoved = 0;
        // A grapheme, or a hard break, starts the next line where it goes back before the box
        // drawn last and down, or lies wholly below the line, as the next line's first does; a
        // superscript followed by text or a subscript stays on its line whatever their heights, as
        // the guard reads rows (DOCE-PAGINATION-11.4). A hard break wholly below the line starts
        // the next, wherever it is drawn along it: after words the block does not hold, as a
        // caption's label in parts. One drawn nowhere, such as a collapsed space, stays on the
        // line it follows.
        const place = (drawn: DOMRect | undefined, kind: BoxKind = 'text', moved = 0) => {
          if (!drawn) return;
          // A hard break is not moved with the line it ends (de-forced-lines__shifted): it is
          // read where that line is drawn.
          const by = kind === 'break' && moved === 0 ? (rtl ? -lastMoved : lastMoved) : 0;
          const rect = by ? new DOMRect(drawn.x + by, drawn.y, drawn.width, drawn.height) : drawn;
          if (row && last) {
            const shift = startOf(rect) - startOf(last);
            // An empty line's break is drawn without width where the next line starts: what follows
            // it at its start and lower is on the next line, though rows overlap where the line
            // height is below the font's box (code at 1.15).
            const sameStart =
              Math.abs(shift) <= 0.5 &&
              (last.width > 1.5 || lastKind === 'break') &&
              rect.top > last.top + 2;
            // A wide atom can stand alone, with the next line indented into its width.
            const belowAtom =
              lastKind === 'atom' && shift < last.width - 1.5 && rect.top > last.top + 2;
            // Two boxes on one row never overlap along it: one drawn lower that starts before the
            // box before it ends is the next line's, as a short line aligned to the end whose one
            // glyph lies under the last glyph of the line before it.
            const inside = startOf(rect) < endOf(last) - 1.5 && rect.top > last.top + 2;
            const back =
              (shift < -1.5 || sameStart || belowAtom || inside) && rect.top > row.top + 2;
            const below =
              rect.top >= row.bottom - 0.5 &&
              (kind === 'break' ||
                startOf(rect) <= endOf(last) + 0.5 ||
                rect.top >= row.bottom + 2);
            if (back || below) {
              if (!lines.length) firstRows.push(row);
              lines.push(line);
              line = '';
              row = null;
            } else if (kind === 'break') {
              // A hard break that ends the line it is on draws nothing there, and is not moved
              // with a line drawn moved in by its indent: what follows is read against the box
              // drawn before it.
              row = { top: Math.min(row.top, rect.top), bottom: Math.max(row.bottom, rect.bottom) };
              return;
            }
          }
          row = row
            ? { top: Math.min(row.top, rect.top), bottom: Math.max(row.bottom, rect.bottom) }
            : { top: rect.top, bottom: rect.bottom };
          last = rect;
          lastKind = kind;
          lastMoved = moved;
        };
        // Text the writer cannot edit is drawn beside the block's own: an atom's node view, a widget
        // inside the block. A block that is locked as a whole, such as a template's, is still read.
        // A footnote marker's number and a template variable's value are laid out on the line, as
        // the computed lines read them.
        const ownText = (node: Node) => {
          // A caption drawn on the engine's lines shows text it does not hold: a later part's caption
          // the first part's text, read as its text, and a label in parts, whose breaks are read.
          if (node.parentElement?.closest('.de-forced-lines__text')) return true;
          if (node.nodeName === 'BR' && node.parentElement?.closest('.de-forced-lines__label'))
            return true;
          if (node.parentElement?.closest('.footnote-reference, [data-footnote-reference]'))
            return true;
          // So is a template variable's value, which the page variables draw inside it.
          if (node.parentElement?.closest('[data-template-variable]')) return true;
          // A footnote entry's number is drawn before its content, which a print copy no longer marks
          // as not editable.
          if (node.parentElement?.closest('.pm-footnote-entry-number')) return false;
          // So is code's gutter and linked code's caption line, which a print copy no longer marks
          // as not editable.
          const beside = node.parentElement?.closest(
            '[contenteditable="false"], .ProseMirror-widget, .de-code-gutter, .doc-linked-code-caption-line',
          );
          return !beside || !block.contains(beside) || beside === block;
        };
        // An inline atom, such as a mention, an abbreviation, an equation or an image, is drawn
        // on a line though none of its text is the block's: its box is read, to start a line
        // that holds the atom alone, and its content is not.
        const atom = (element: Element) => {
          if (element === block) return false;
          if (element.nodeName !== 'IMG' && !element.matches('[contenteditable="false"]'))
            return false;
          const beside = element.closest(BESIDE_ATOMS);
          return !element.matches(ATOM_TEXT) && !(beside && block.contains(beside));
        };
        const walker = document.createTreeWalker(
          block,
          NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
          (node) => {
            const inside = node.parentElement?.closest('[contenteditable="false"], img');
            if (inside && inside !== block && block.contains(inside) && atom(inside))
              return NodeFilter.FILTER_REJECT;
            if (node.nodeType === Node.TEXT_NODE || node.nodeName === 'BR')
              return NodeFilter.FILTER_ACCEPT;
            return node instanceof Element && atom(node)
              ? NodeFilter.FILTER_ACCEPT
              : NodeFilter.FILTER_SKIP;
          },
        );
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (node instanceof Element && node.nodeName !== 'BR') {
            place(
              [...node.getClientRects()].find((each) => each.height > 0),
              'atom',
            );
            continue;
          }
          if (!ownText(node)) continue;
          if (node.nodeName === 'BR') {
            place(boxOf(node, 0, 0), 'break');
            continue;
          }
          const text = node.nodeValue ?? '';
          const shifted = node.parentElement?.closest('.de-forced-lines__shifted');
          const moved =
            shifted instanceof HTMLElement
              ? Number.parseFloat(shifted.style.getPropertyValue('--de-line-indent')) || 0
              : 0;
          for (const { index, segment } of graphemes.segment(text)) {
            // A line feed in preformatted text, such as code's, ends its line as a hard break does.
            const kind = segment === '\n' ? 'break' : 'text';
            place(boxOf(node, index, segment.length), kind, moved);
            line += segment.replaceAll('\u00a0', ' ');
          }
        }
        if (!lines.length && row) firstRows.push(row);
        lines.push(line);
        const [firstRow] = firstRows;
        // What the block generates before its content, such as a heading's number, is drawn but
        // not read: where the content's first row lies a row below the block's first line, that
        // line holds the generated content alone, an empty line of the block's own text. A line's
        // boxes start less than three quarters of a line below its top, a lowered subscript too.
        const before = getComputedStyle(block, '::before');
        const generated =
          !['none', 'normal', ''].includes(before.content) && before.display.startsWith('inline');
        if (firstRow && generated) {
          const style = getComputedStyle(block);
          // The styles' lengths are the block's own, drawn scaled by the page's zoom.
          const box = block.getBoundingClientRect();
          const scale =
            block instanceof HTMLElement && block.offsetHeight > 0
              ? box.height / block.offsetHeight
              : 1;
          const edge =
            Number.parseFloat(style.borderTopWidth) + Number.parseFloat(style.paddingTop);
          const lineHeight = style.lineHeight.endsWith('px')
            ? Number.parseFloat(style.lineHeight)
            : Number.parseFloat(style.fontSize) * 1.2;
          if (firstRow.top - box.top - edge * scale > lineHeight * 0.75 * scale) lines.unshift('');
        }
        return lines;
      });
    },
    [blocks, pagesSelector(pagesIn)] as const,
  );
}

/** A text block fragment with the lines computed for it, to compare with the lines drawn. */
export interface ComputedBlock extends BlockAt {
  readonly lines: readonly string[];
}

/** A block whose drawn lines differ from the computed ones, or that is not drawn. */
export interface LineMismatch {
  readonly page: number;
  /** The block, as `elementId#part`. */
  readonly block: string;
  readonly computed: readonly string[];
  readonly drawn: readonly string[] | null;
}

// Spaces as the stored text holds them: a no-break space a browser kept at a writer's edge is a space.
const plain = (text: string) => text.replaceAll('\u00a0', ' ');

/**
 * The blocks of the engine's result (`textLines()`) that the engine laid out, with their lines'
 * text, to read on the pages: a header's, footer's or footnote entry's by its region and its index in it.
 */
export function blocksToRead(
  computed: readonly { readonly blocks: readonly TextBlockLines[] }[],
): ComputedBlock[] {
  return computed.flatMap(({ blocks }, index) => {
    const inRegion = { header: 0, footer: 0, footnotes: 0 };
    return blocks.flatMap((block) => {
      const region = block.region
        ? { name: block.region, index: (inRegion[block.region] += 1) - 1 }
        : undefined;
      if (!block.lines) return [];
      const lines = block.lines.map((line) => plain(line.text));
      const { elementId, part, captionOf } = block;
      const drawn = { page: index, elementId, part, region, lines };
      return [captionOf ? { ...drawn, captionOf } : drawn];
    });
  });
}

/**
 * The computed blocks of the engine's result (`textLines()`), with their lines' text, and those
 * the pages draw otherwise: each block whose drawn lines differ in count or text.
 */
export async function mismatchedLines(
  page: Page,
  computed: readonly { readonly blocks: readonly TextBlockLines[] }[],
  pagesIn: PagesIn = 'editor',
): Promise<LineMismatch[]> {
  const asked = blocksToRead(computed);
  const drawn = await readDrawnLines(page, asked, pagesIn);
  return asked.flatMap((block, index) => {
    const own = drawn[index]?.map(plain) ?? null;
    const same =
      own !== null &&
      own.length === block.lines.length &&
      own.every((text, at) => text === block.lines[at]);
    return same
      ? []
      : [
          {
            page: block.page,
            block: `${block.elementId}#${String(block.part)}`,
            computed: block.lines,
            drawn: own,
          },
        ];
  });
}

/** What `mismatchedLines` reads of a computed block. */
interface TextBlockLines {
  readonly elementId: string;
  readonly part: number;
  readonly region?: 'header' | 'footer' | 'footnotes' | undefined;
  readonly lines: readonly { readonly text: string }[] | null;
  readonly captionOf?: { readonly elementId: string; readonly part: number } | undefined;
}

/**
 * The code blocks and linked code the pages draw on forced lines, the editor's by default, whose gutter of line numbers is not drawn
 * on their lines: each number whose row is not the first row of its line of code, and each gutter
 * that does not end where its code does, as `id: what`.
 */
export function misplacedLineNumbers(page: Page, pagesIn: PagesIn = 'editor'): Promise<string[]> {
  return page.evaluate((pages) => {
    const misplaced: string[] = [];
    const range = document.createRange();
    // The top of the first character of each line of code, or null for an empty line.
    const lineTops = (code: Element) => {
      const tops: (number | null)[] = [null];
      const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.nodeValue ?? '';
        for (let index = 0; index < text.length; index += 1) {
          if (text[index] === '\n') {
            tops.push(null);
            continue;
          }
          if (tops.at(-1) !== null) continue;
          range.setStart(node, index);
          range.setEnd(node, index + 1);
          const rect = [...range.getClientRects()].find((each) => each.height > 0);
          tops[tops.length - 1] = rect ? rect.top : null;
        }
      }
      return tops;
    };
    // A code block's own element, or linked code's around its pre.
    for (const pre of document.querySelectorAll(
      `${pages} :is(pre.de-forced-lines, .de-forced-lines > pre):has(> .de-code-gutter)`,
    )) {
      const code = pre.querySelector(':scope > code');
      if (!code) continue;
      const id = pre.closest('[data-id]')?.getAttribute('data-id') ?? '';
      const tops = lineTops(code);
      const numbers = [...pre.querySelectorAll('.de-code-gutter__number')];
      // A number's glyphs sit at the same height from its row's top on every row, whatever the
      // fonts make that height, so each number keeps the first one's distance to its line.
      let offset: number | null = null;
      numbers.forEach((number, index) => {
        const top = tops[index];
        if (top === undefined || top === null) return;
        const distance = number.getBoundingClientRect().top - top;
        offset ??= distance;
        if (Math.abs(distance - offset) > 1)
          misplaced.push(
            `${id}: number ${String(index + 1)} is ${distance.toFixed(1)} from its line, the first ${offset.toFixed(1)}`,
          );
      });
      const last = pre.querySelector('.de-code-gutter__line:last-child');
      const end =
        code.getBoundingClientRect().bottom -
        Number.parseFloat(getComputedStyle(code).paddingBottom);
      const gutterEnd = last?.getBoundingClientRect().bottom ?? end;
      if (Math.abs(gutterEnd - end) > 1)
        misplaced.push(
          `${id}: gutter ends at ${gutterEnd.toFixed(1)}, its code at ${end.toFixed(1)}`,
        );
    }
    return misplaced;
  }, pagesSelector(pagesIn));
}
