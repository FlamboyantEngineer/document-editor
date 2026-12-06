// Reads the pages of the regression lab as a reader sees them, for its scenarios
// (`e2e/regression.spec.ts`, DOCE-LABS-4). Counters are followed in document order without nested
// scopes, which is how the reference stylesheet uses them; an ordered list's own counter is followed
// inside the list.

/** A heading on a page, its number as the reference stylesheet draws it before its text. */
export interface HeadingRead {
  readonly level: number;
  readonly label: string;
  readonly text: string;
}

/** A block at the top level of a page's content. */
export interface BlockRead {
  readonly tag: string;
  readonly id: string | null;
  readonly part: number | null;
  /** How many lines the block's fragment shows on the page, for a paragraph. */
  readonly lines: number;
}

/** A page as the reader sees it. */
export interface PageRead {
  readonly section: string | null;
  readonly width: number;
  readonly height: number;
  /** Whether the page's content runs past its bottom. */
  readonly overflows: boolean;
  readonly blocks: readonly BlockRead[];
  readonly headings: readonly HeadingRead[];
  /** The numbers of each ordered list fragment's items, as the stylesheet's counters draw them. */
  readonly lists: readonly { id: string | null; part: number; numbers: number[] }[];
  readonly tables: readonly {
    id: string | null;
    part: number;
    headerRows: number;
    bodyRows: string[];
    caption: string | null;
    /** Whether the stylesheet shows the caption on this part. */
    captionShown: boolean;
  }[];
  readonly code: readonly { id: string | null; part: number; lineStart: number; lines: string[] }[];
  /** The footnote marks in the page's text and its footnote entries, with their numbers. */
  readonly footnoteMarks: readonly { id: string; number: string }[];
  readonly footnoteEntries: readonly { id: string; number: string }[];
  readonly header: string;
  readonly footer: string;
}

const pairs = (value: string, initial: number) => {
  const out: [string, number][] = [];
  const words = value === 'none' ? [] : value.trim().split(/\s+/);
  for (let index = 0; index < words.length; index += 1) {
    const name = words[index] ?? '';
    const next = Number(words[index + 1]);
    if (Number.isFinite(next) && words[index + 1] !== undefined && name !== '') {
      out.push([name, next]);
      index += 1;
    } else if (name !== '') out.push([name, initial]);
  }
  return out;
};
const apply = (style: CSSStyleDeclaration, into: Map<string, number>) => {
  for (const [name, value] of pairs(style.counterReset, 0)) into.set(name, value);
  for (const [name, value] of pairs(style.counterIncrement, 1))
    into.set(name, (into.get(name) ?? 0) + value);
  for (const [name, value] of pairs(style.counterSet, 0)) into.set(name, value);
};
const roman = (value: number) => {
  const numerals: [number, string][] = [
    [1000, 'm'],
    [900, 'cm'],
    [500, 'd'],
    [400, 'cd'],
    [100, 'c'],
    [90, 'xc'],
    [50, 'l'],
    [40, 'xl'],
    [10, 'x'],
    [9, 'ix'],
    [5, 'v'],
    [4, 'iv'],
    [1, 'i'],
  ];
  let rest = value;
  let out = '';
  for (const [amount, numeral] of numerals) {
    while (rest >= amount) {
      out += numeral;
      rest -= amount;
    }
  }
  return out;
};
const alpha = (value: number) => {
  let rest = value;
  let out = '';
  while (rest > 0) {
    rest -= 1;
    out = String.fromCharCode(97 + (rest % 26)) + out;
    rest = Math.floor(rest / 26);
  }
  return out;
};
const formatted = (value: number, style: string) => {
  // The reference stylesheet names its own counter styles after the built-in ones (`de-lower-roman`).
  if (style.endsWith('lower-roman')) return roman(value);
  if (style.endsWith('upper-roman')) return roman(value).toUpperCase();
  if (/lower-(alpha|latin)$/.test(style)) return alpha(value);
  if (/upper-(alpha|latin)$/.test(style)) return alpha(value).toUpperCase();
  return String(value);
};
const label = (content: string, counters: ReadonlyMap<string, number>) => {
  if (content === 'none' || content === 'normal') return '';
  const tokens = content.matchAll(
    /"((?:[^"\\]|\\.)*)"|counter\(\s*([\w-]+)\s*(?:,\s*([\w-]+)\s*)?\)/g,
  );
  return [...tokens]
    .map(([, text, name, style]) =>
      name ? formatted(counters.get(name) ?? 0, style ?? 'decimal') : (text ?? ''),
    )
    .join('');
};
const part = (element: Element) => Number(element.getAttribute('data-split-part-index') ?? 0);
const listNumbers = (list: Element) => {
  const own = new Map<string, number>();
  apply(getComputedStyle(list), own);
  return [...list.children].map((item) => {
    apply(getComputedStyle(item), own);
    return own.get('ordered-list') ?? 0;
  });
};
const isHeaderRow = (row: Element) =>
  row.children.length > 0 && [...row.children].every((cell) => cell.tagName === 'TH');
const text = (element: Element | null) => element?.textContent?.trim() ?? '';

/** Reads every page of the document editor. */
export function readPages(): PageRead[] {
  const counters = new Map<string, number>();
  const content = document.querySelector('.de-document-editor__content');
  const headings = new Map<Element, string>();
  for (const element of content?.querySelectorAll('*') ?? []) {
    apply(getComputedStyle(element), counters);
    if (/^H[1-6]$/.test(element.tagName)) {
      apply(getComputedStyle(element, '::before'), counters);
      headings.set(element, label(getComputedStyle(element, '::before').content, counters));
    }
  }
  return [...(content?.querySelectorAll('.pm-page') ?? [])].map((page) => {
    const body = page.querySelector<HTMLElement>('.pm-page-content');
    const box = page.getBoundingClientRect();
    return {
      section: page.closest('.pm-section')?.getAttribute('data-section-name') ?? null,
      width: Math.round(box.width),
      height: Math.round(box.height),
      overflows: body ? body.scrollHeight > body.clientHeight + 1 : false,
      blocks: [...(body?.children ?? [])].map((block) => {
        const lineHeight = Number.parseFloat(getComputedStyle(block).lineHeight);
        return {
          tag: block.tagName.toLowerCase(),
          id: block.getAttribute('data-id'),
          part: block.hasAttribute('data-split-part-index') ? part(block) : null,
          lines:
            block.tagName === 'P' && lineHeight > 0
              ? Math.round(block.getBoundingClientRect().height / lineHeight)
              : 0,
        };
      }),
      headings: [...(body?.querySelectorAll('h1, h2, h3, h4, h5, h6') ?? [])].map((heading) => ({
        level: Number(heading.tagName.slice(1)),
        label: headings.get(heading) ?? '',
        text: text(heading),
      })),
      lists: [...(body?.querySelectorAll(':scope > ol') ?? [])].map((list) => ({
        id: list.getAttribute('data-id'),
        part: part(list),
        numbers: listNumbers(list),
      })),
      tables: [...(body?.querySelectorAll(':scope > .doc-table-figure > table') ?? [])].map(
        (table) => {
          const rows = [...table.querySelectorAll(':scope > tbody > tr, :scope > thead > tr')];
          // The caption before the table, a later part's showing the caption's text it repeats.
          const line = table.parentElement?.querySelector(':scope > .doc-caption-line') ?? null;
          const repeated = line?.querySelector('[data-continued-text]') ?? null;
          return {
            id: table.getAttribute('data-id'),
            part: part(table),
            headerRows: rows.filter(isHeaderRow).length,
            bodyRows: rows.flatMap((row) =>
              isHeaderRow(row) ? [] : [row.getAttribute('data-id') ?? ''],
            ),
            caption: repeated
              ? repeated.getAttribute('data-continued-text')
              : line
                ? text(line)
                : null,
            captionShown: line !== null && getComputedStyle(line).display !== 'none',
          };
        },
      ),
      code: [...(body?.querySelectorAll('pre') ?? [])].map((code) => ({
        id: code.getAttribute('data-id'),
        part: part(code),
        lineStart: Number(code.getAttribute('data-code-line-start') ?? 1),
        lines: (code.querySelector('code')?.textContent ?? code.textContent ?? '').split('\n'),
      })),
      footnoteMarks: [...(body?.querySelectorAll('sup[data-footnote-id]') ?? [])].map((mark) => ({
        id: mark.getAttribute('data-footnote-id') ?? '',
        number: text(mark),
      })),
      footnoteEntries: [...page.querySelectorAll('.pm-footnote-entry[data-footnote-id]')].map(
        (entry) => ({
          id: entry.getAttribute('data-footnote-id') ?? '',
          number: text(entry.querySelector('.pm-footnote-entry-number')),
        }),
      ),
      header: text(page.querySelector('.pm-page-header')),
      footer: text(page.querySelector('.pm-page-footer')),
    };
  });
}
