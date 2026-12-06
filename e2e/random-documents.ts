// Seeded random stored documents and templates for the random-document test (DOCE-LABS-8.14).
// A seed, a profile and a kind of template make one document and its template, the same on every
// run and machine: the numbers come from a linear congruential generator, never from
// `Math.random`. Seed n of a profile on the base or the random template is the document the
// pagination review drew as that seed, so a seed it reported reads the same here.

import type { DocumentFile, StoredMark, StoredNode, TemplateFile } from '../src/model/index.js';

// A stored node's attributes, set one at a time as the draws decide them.
type StoredAttrs = NonNullable<StoredNode['attrs']>;

/** The block kinds a profile draws from, and whether it holds inline nodes and footnotes. */
export interface Profile {
  readonly kinds: readonly BlockKind[];
  readonly atoms: boolean;
  readonly footnotes: boolean;
  /** The share of words taken from other scripts, emoji and soft hyphens. */
  readonly rare: number;
}

type BlockKind =
  | 'paragraph'
  | 'heading'
  | 'list'
  | 'quote'
  | 'table'
  | 'code'
  | 'figure'
  | 'math'
  | 'columns'
  | 'rule'
  | 'pageBreak';

/** The profiles, by name: what their documents are made of. */
export const PROFILES = {
  text: {
    kinds: ['paragraph', 'paragraph', 'paragraph', 'heading'],
    atoms: false,
    footnotes: false,
    rare: 0,
  },
  marks: {
    kinds: ['paragraph', 'paragraph', 'heading', 'quote'],
    atoms: true,
    footnotes: false,
    rare: 0.02,
  },
  notes: {
    kinds: ['paragraph', 'paragraph', 'paragraph', 'heading', 'list'],
    atoms: true,
    footnotes: true,
    rare: 0,
  },
  tables: {
    kinds: ['paragraph', 'table', 'table', 'heading'],
    atoms: true,
    footnotes: true,
    rare: 0,
  },
  lists: {
    kinds: ['paragraph', 'list', 'list', 'quote', 'heading'],
    atoms: true,
    footnotes: true,
    rare: 0,
  },
  objects: {
    kinds: ['paragraph', 'figure', 'code', 'math', 'columns', 'rule', 'heading', 'pageBreak'],
    atoms: true,
    footnotes: false,
    rare: 0,
  },
  all: {
    kinds: [
      'paragraph',
      'paragraph',
      'paragraph',
      'heading',
      'list',
      'quote',
      'table',
      'code',
      'figure',
      'math',
      'columns',
      'rule',
    ],
    atoms: true,
    footnotes: true,
    rare: 0.01,
  },
} as const satisfies Readonly<Record<string, Profile>>;

export type ProfileName = keyof typeof PROFILES;

/**
 * The template a document is laid out with: `base`, the regression set's base template with a
 * random paragraph alignment and the custom styles; `random`, every page, style, region and
 * footnote setting drawn at random; `sections`, a random template of two or three sections, each
 * with its own pages, headers and footers of styled blocks (headings, custom styles, lists, quotes,
 * tables, code), footnote settings and paragraph style, or the template's.
 */
export type TemplateKind = 'base' | 'random' | 'sections';

/** One random document and its template. */
export interface RandomDocument {
  readonly file: DocumentFile;
  readonly template: TemplateFile;
}

/** The numbers a seed gives, each in [0, 1). */
type Next = () => number;

function numbers(seed: number): Next {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 4_294_967_296;
  };
}

const WORDS = (
  'the ridge station reports rainfall every morning and evening while Wavy Type fjords AVA TOY keep ' +
  'long words like state-of-the-art naïve café office waffle affluent Tokyo AWAY Yo. To, P.O. L’Avenir “quoted” ' +
  '3.14 1,000 12:30 a/b and/or https://example.com/a/very/long/path?query=1&more=2 e-mail re-read ' +
  'of in at on by we it is as be or if so no up to do go I a A extraordinary internationalisation ' +
  'pressure humidity temperature barometer lantern keeper logbook visibility — – … (parenthetical) [bracket] ' +
  'x y z VA We Ta fi fl ffi 100% #42 $9.99 don’t it’s O’Brien co-operate non-breaking'
).split(' ');
const RARE = [
  'Łódź',
  'αβγδ',
  'Привет',
  '日本語のテキスト',
  '😀',
  '👨‍👩‍👧‍👦',
  'שלום',
  'Zürich',
  'ő',
  'x­tra­ordi­nary',
  'a b',
  'tab\tbed',
];
const MARKS = ['bold', 'italic', 'underline', 'strike', 'code', 'superscript', 'subscript', 'link'];
const INLINE_MATH = [
  'E = mc^2',
  String.raw`\frac{a}{b}`,
  'x_i^2',
  String.raw`\sum_{i=1}^{n} i`,
  String.raw`\sqrt{x^2+y^2}`,
];
const DISPLAY_MATH = [
  'a^2 + b^2 = c^2',
  String.raw`\int_0^1 x^2 \, dx = \frac{1}{3}`,
  String.raw`\begin{aligned} a &= b + c \\ d &= e + f + g \end{aligned}`,
  String.raw`\sum_{k=1}^{n} k = \frac{n(n+1)}{2}`,
];
const STYLES = [
  'al-left',
  'al-right',
  'al-center',
  'al-justify',
  'big',
  'small',
  'mono',
  'sans',
  'tight',
  'loose',
];
// A one-pixel image, so no figure waits on the network.
const PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/** Draws from one seed's numbers, in the order the document is built. */
function drawer(next: Next) {
  let ids = 0;
  const pick = <const T>(list: readonly T[]): T => {
    const item = list[Math.floor(next() * list.length)];
    if (item === undefined) throw new RangeError('Nothing to pick from an empty list');
    return item;
  };
  const between = (low: number, high: number) => low + Math.floor(next() * (high - low + 1));
  const chance = (share: number) => next() < share;
  const words = (count: number, rare: number) =>
    Array.from({ length: count }, () => (chance(rare) ? pick(RARE) : pick(WORDS))).join(' ');
  // An element id: random high digits, and the count in the low ones, so no two are the same.
  const id = () => {
    ids += 1;
    const value = (Math.floor(next() * 0xff_ff) << 16) | (ids & 0xff_ff);
    return (value >>> 0).toString(16).padStart(8, '0');
  };
  return { next, pick, between, chance, words, id };
}

type Draw = ReturnType<typeof drawer>;

/** What the inline content being drawn may hold. */
interface Inline {
  readonly profile: Profile;
  readonly atoms: boolean;
  readonly footnotes: boolean;
}

function marksOf(draw: Draw): StoredMark[] {
  if (!draw.chance(0.3)) return [];
  const first = draw.pick(MARKS);
  const marks: StoredMark[] = [
    first === 'link' ? { type: 'link', attrs: { href: 'https://example.com/' } } : { type: first },
  ];
  if (draw.chance(0.25)) {
    const second = draw.pick(['bold', 'italic']);
    if (second !== first) marks.push({ type: second });
  }
  return marks;
}

// An inline node after a run of text, or none: breaks, math, images, mentions, abbreviations,
// variables and footnotes.
function atom(draw: Draw, inline: Inline): StoredNode | null {
  const at = draw.next();
  if (at < 0.05) return { type: 'lineBreak' };
  if (at < 0.1) return { type: 'math', attrs: { source: draw.pick(INLINE_MATH) } };
  if (at < 0.13)
    return {
      type: 'image',
      attrs: { src: PIXEL, alt: 'dot', width: draw.between(8, 60), height: draw.between(8, 60) },
    };
  if (at < 0.16)
    return {
      type: 'mention',
      attrs: { person: 'person-01', label: draw.pick(['Alex Doe', 'Sam Long-Name Example']) },
    };
  if (at < 0.19)
    return {
      type: 'abbreviation',
      attrs: { entry: 'abbr-01', abbreviation: 'AWS', expansion: 'automatic weather station' },
    };
  if (at < 0.21) return { type: 'variable', attrs: { key: 'document.title' } };
  if (at < 0.3 && inline.footnotes) {
    const attrs = { id: `fn-${draw.id()}`, elementId: draw.id() };
    const length = draw.chance(0.2) ? 120 : 30;
    const note = { ...inline, atoms: false, footnotes: false };
    return { type: 'footnote', attrs, content: inlineContent(draw, note, draw.between(2, length)) };
  }
  return null;
}

/** Runs of words, some marked, with inline nodes between them; `total` words in all. */
function inlineContent(draw: Draw, inline: Inline, total: number): StoredNode[] {
  const content: StoredNode[] = [];
  let left = total;
  while (left > 0) {
    const count = Math.min(left, draw.between(1, 12));
    left -= count;
    const marks = marksOf(draw);
    const text = draw.words(count, inline.profile.rare) + (left > 0 ? ' ' : '');
    content.push(marks.length > 0 ? { type: 'text', text, marks } : { type: 'text', text });
    const node = left > 0 && inline.atoms ? atom(draw, inline) : null;
    if (node) content.push(node);
  }
  return content;
}

const plain = (profile: Profile): Inline => ({ profile, atoms: false, footnotes: false });
const full = (profile: Profile, footnotes = profile.footnotes): Inline => ({
  profile,
  atoms: profile.atoms,
  footnotes,
});

// A type, not an interface, so that it fits the stored node's open attributes.
type ParagraphAttrs = {
  id: string;
  style?: string;
  level?: number;
};

function paragraph(draw: Draw, profile: Profile, longest = 140, footnotes = true): StoredNode {
  const attrs: ParagraphAttrs = { id: draw.id() };
  const styled = draw.chance(0.45);
  const style = draw.pick(STYLES);
  if (styled) attrs.style = style;
  else if (draw.chance(0.15)) attrs.level = draw.between(1, 3);
  const empty = draw.chance(0.1);
  const words = empty ? 0 : draw.chance(0.5) ? draw.between(3, 30) : draw.between(20, longest);
  const inline = full(profile, profile.footnotes && footnotes);
  return { type: 'paragraph', attrs, content: words ? inlineContent(draw, inline, words) : [] };
}

function heading(draw: Draw, profile: Profile): StoredNode {
  const level = draw.between(1, 6);
  const attrs: StoredAttrs = { id: draw.id() };
  if (level > 1) attrs.level = level;
  const words = draw.chance(0.15) ? draw.between(15, 40) : draw.between(1, 8);
  return { type: 'heading', attrs, content: inlineContent(draw, plain(profile), words) };
}

function list(draw: Draw, profile: Profile, depth = 0): StoredNode {
  const ordered = draw.chance(0.5);
  const items = draw.between(1, depth ? 4 : 12);
  const attrs: StoredAttrs = { id: draw.id() };
  if (ordered && draw.chance(0.2)) attrs.start = draw.between(2, 120);
  const item = (): StoredNode => {
    const itemAttrs = { id: draw.id() };
    const content = [paragraph(draw, profile, 70)];
    if (draw.chance(0.15)) content.push(paragraph(draw, profile, 50));
    if (depth < 2 && draw.chance(0.2)) content.push(list(draw, profile, depth + 1));
    return { type: 'listItem', attrs: itemAttrs, content };
  };
  const content = Array.from({ length: items }, item);
  return { type: ordered ? 'orderedList' : 'bulletList', attrs, content };
}

function quote(draw: Draw, profile: Profile): StoredNode {
  const attrs = { id: draw.id() };
  const content = Array.from({ length: draw.between(1, 4) }, () => paragraph(draw, profile, 120));
  return { type: 'blockquote', attrs, content };
}

function caption(draw: Draw, profile: Profile, longest: number): StoredNode {
  return {
    type: 'caption',
    content: inlineContent(draw, plain(profile), draw.between(2, longest)),
  };
}

// A cell's paragraphs take no style or level: their attributes are their ids alone.
function cell(draw: Draw, profile: Profile, type: string, wide: boolean): StoredNode {
  const attrs: StoredAttrs = { id: draw.id() };
  if (draw.chance(0.15)) attrs.align = draw.pick(['left', 'center', 'right']);
  const content = [{ ...paragraph(draw, profile, wide ? 60 : 12), attrs: { id: draw.id() } }];
  if (draw.chance(0.08))
    content.push({ ...paragraph(draw, profile, 20), attrs: { id: draw.id() } });
  return { type, attrs, content };
}

function table(draw: Draw, profile: Profile): StoredNode {
  const columns = draw.between(2, 6);
  const rows = draw.between(2, draw.chance(0.3) ? 40 : 10);
  const header = draw.chance(0.7);
  // One column may hold longer text than the others.
  const wideColumn = draw.between(0, columns - 1);
  const attrs = { id: draw.id() };
  const content = draw.chance(0.5) ? [caption(draw, profile, 25)] : [];
  for (let row = 0; row < rows; row += 1) {
    const rowAttrs = { id: draw.id() };
    const type = header && row === 0 ? 'tableHeader' : 'tableCell';
    const cells = Array.from({ length: columns }, (_, column) =>
      cell(draw, profile, type, column === wideColumn && draw.chance(0.5)),
    );
    content.push({ type: 'tableRow', attrs: rowAttrs, content: cells });
  }
  return { type: 'table', attrs, content };
}

function code(draw: Draw, profile: Profile): StoredNode {
  const lines = draw.between(1, draw.chance(0.2) ? 90 : 14);
  const line = (at: number) => {
    if (draw.chance(0.1)) return '';
    const indent = '  '.repeat(draw.between(0, 3));
    const count = draw.between(1, draw.chance(0.15) ? 30 : 5);
    return `${indent}const value${String(at)} = compute(${draw.words(count, 0).replaceAll(' ', ', ')});`;
  };
  const text = Array.from({ length: lines }, (_, at) => line(at)).join('\n');
  const attrs = { id: draw.id(), language: 'typescript' };
  const content = draw.chance(0.4) ? [caption(draw, profile, 20)] : [];
  // A code block of one empty line holds no text node.
  if (text) content.push({ type: 'text', text });
  return { type: 'codeBlock', attrs, content };
}

function figure(draw: Draw, profile: Profile): StoredNode {
  const width = draw.between(40, 900);
  const height = draw.between(30, 700);
  const attrs = { id: draw.id(), src: PIXEL, alt: 'Figure', width, height };
  return { type: 'figure', attrs, content: draw.chance(0.8) ? [caption(draw, profile, 30)] : [] };
}

function columnsBlock(draw: Draw, profile: Profile): StoredNode {
  const preset = draw.pick(['equal', 'thirds', 'third_two_thirds', 'two_thirds_third']);
  const count = preset === 'thirds' ? 3 : 2;
  const attrs: StoredAttrs = { id: draw.id() };
  // Equal halves are the default, stored without a preset.
  if (preset !== 'equal') attrs.preset = preset;
  const column = (): StoredNode => {
    const columnAttrs = { id: draw.id() };
    const content = Array.from({ length: draw.between(1, 3) }, () =>
      paragraph(draw, profile, 80, false),
    );
    return { type: 'column', attrs: columnAttrs, content };
  };
  return { type: 'columns', attrs, content: Array.from({ length: count }, column) };
}

function block(draw: Draw, profile: Profile): StoredNode {
  const kind = draw.pick(profile.kinds);
  switch (kind) {
    case 'heading':
      return heading(draw, profile);
    case 'list':
      return list(draw, profile);
    case 'quote':
      return quote(draw, profile);
    case 'table':
      return table(draw, profile);
    case 'code':
      return code(draw, profile);
    case 'figure':
      return figure(draw, profile);
    case 'math':
      return { type: 'mathBlock', attrs: { id: draw.id(), source: draw.pick(DISPLAY_MATH) } };
    case 'columns':
      return columnsBlock(draw, profile);
    case 'rule':
      return { type: 'rule', attrs: { id: draw.id() } };
    case 'pageBreak':
      return { type: 'pageBreak', attrs: { id: draw.id() } };
    case 'paragraph':
      return paragraph(draw, profile);
  }
}

// The base template's paragraph alignment, drawn twice as often for left and justified text.
const ALIGNMENTS = ['left', 'left', 'justify', 'justify', 'right', 'center'] as const;

const CUSTOM_STYLES = {
  'al-left': { alignment: 'left' },
  'al-right': { alignment: 'right' },
  'al-center': { alignment: 'center' },
  'al-justify': { alignment: 'justify' },
  big: { size: '17pt', lineHeight: 1.1 },
  small: { size: '7.5pt', lineHeight: 1.7 },
  mono: { font: 'Courier New', size: '10pt' },
  sans: { font: 'Arial', size: '11.5pt', alignment: 'justify' },
  tight: { lineHeight: 1, spaceAfter: '0pt' },
  loose: { lineHeight: 2.2, spaceBefore: '9pt' },
} as const;

const FONTS = ['Serif', 'Arial', 'Courier New', 'Lab Geist', 'Georgia'];
const SIZES = ['9pt', '10pt', '10.5pt', '11pt', '12pt', '13px', '14pt', '8pt', '11.3pt'];
const LINE_HEIGHTS = [1, 1.15, 1.2, 1.4, 1.5, 1.75, 2, 1.33];
const SPACES = ['0pt', '3pt', '6pt', '8pt', '12pt', '0.5em', '1.3mm', '7px'];
// A header's or footer's spacing must be an absolute length: a template with a font-relative one
// does not validate.
const REGION_SPACES = SPACES.filter((space) => !space.endsWith('em'));

function textStyle(draw: Draw) {
  return {
    font: draw.pick(FONTS),
    size: draw.pick(SIZES),
    lineHeight: draw.pick(LINE_HEIGHTS),
    spaceBefore: draw.pick(SPACES),
    spaceAfter: draw.pick(SPACES),
  };
}

// A header or footer of a few lines of words, the first ending with the page number and count.
function randomRegion(draw: Draw, lines: number) {
  const line = (at: number): StoredNode => {
    const text = { type: 'text', text: `${draw.words(draw.between(1, 12), 0)} ` };
    const numbers =
      at === 0
        ? [
            { type: 'variable', attrs: { key: 'page.current' } },
            { type: 'text', text: ' / ' },
            { type: 'variable', attrs: { key: 'page.total' } },
          ]
        : [];
    return { type: 'paragraph', content: [text, ...numbers] };
  };
  const content = Array.from({ length: lines }, (_, at) => line(at));
  return draw.chance(0.5) ? { content, spacingToContent: draw.pick(REGION_SPACES) } : { content };
}

function randomStyles(draw: Draw) {
  const page = randomPage(draw);
  const aligned = { ...textStyle(draw), alignment: draw.pick(ALIGNMENTS) };
  const paragraphStyle = draw.chance(0.3)
    ? { ...aligned, indentation: draw.pick(SPACES) }
    : aligned;
  const title = { ...textStyle(draw), size: '22pt', alignment: draw.pick(ALIGNMENTS) };
  const heading1 = {
    ...textStyle(draw),
    size: draw.pick(['16pt', '18pt', '20pt']),
    alignment: draw.pick(ALIGNMENTS),
  };
  const heading2 = { ...textStyle(draw), size: draw.pick(['13pt', '14pt', '15pt']) };
  const heading3 = { ...textStyle(draw), weight: draw.pick([400, 500, 600, 700]) };
  const heading4 = textStyle(draw);
  const list = {
    indentation: draw.pick(['12pt', '24pt', '36pt', '0.5in']),
    spaceBefore: draw.pick(SPACES),
    spaceAfter: draw.pick(SPACES),
  };
  const table = {
    cellPadding: draw.pick(['2pt', '4pt', '6pt', '1mm', '5px']),
    border: { width: draw.pick(['0.5pt', '1px', '1.5pt', '2px', '0.75pt']) },
    repeatHeader: draw.chance(0.7),
    caption: { placement: draw.pick(['above', 'below']) },
  };
  const figure = {
    caption: {
      placement: draw.pick(['above', 'below']),
      alignment: draw.pick(['left', 'center', 'right']),
    },
  };
  const codeBlock = {
    ...textStyle(draw),
    font: 'Courier New',
    lineNumbers: draw.pick(['all', 'none']),
  };
  const styles = {
    paragraph: paragraphStyle,
    title,
    heading1,
    heading2,
    heading3,
    heading4,
    list,
    table,
    figure,
    codeBlock,
    custom: CUSTOM_STYLES,
  };
  return { page, styles };
}

function randomTemplate(draw: Draw): TemplateFile {
  const { page, styles } = randomStyles(draw);
  const header = randomRegion(draw, draw.between(1, 3));
  const footer = randomRegion(draw, draw.between(1, 2));
  const footnotes = {
    numbering: draw.pick(['document', 'page']),
    spacingToContent: draw.pick(SPACES),
    entrySpacing: draw.pick(SPACES),
    separator: { enabled: draw.chance(0.8), thickness: draw.pick(['0.5pt', '1px', '2px']) },
    text: { ...textStyle(draw), size: draw.pick(['8pt', '9pt', '7.5pt']) },
  };
  return {
    formatVersion: 1,
    id: TEMPLATE_ID,
    parent: 'regression-base',
    page,
    styles,
    header,
    footer,
    footnotes,
  };
}

// A block of a header or footer: a few words with the page number, in a heading, a custom style,
// a list, a quote, a table or a code block, or with inline code.
function regionBlock(draw: Draw, numbered: boolean): StoredNode {
  const words = (): StoredNode => ({ type: 'text', text: draw.words(draw.between(1, 8), 0) });
  const line = (): StoredNode => ({ type: 'paragraph', content: [words()] });
  const number: StoredNode[] = numbered
    ? [
        { type: 'text', text: ' ' },
        { type: 'variable', attrs: { key: 'page.current' } },
      ]
    : [];
  const kind = draw.pick([
    'plain',
    'heading',
    'custom',
    'list',
    'quote',
    'table',
    'code',
    'code mark',
  ]);
  switch (kind) {
    case 'heading':
      return {
        type: 'heading',
        attrs: { level: draw.between(1, 3) },
        content: [words(), ...number],
      };
    case 'custom':
      return {
        type: 'paragraph',
        attrs: { style: draw.pick(STYLES) },
        content: [words(), ...number],
      };
    case 'list': {
      const item = (): StoredNode => ({ type: 'listItem', content: [line()] });
      const content = Array.from({ length: draw.between(1, 3) }, item);
      return { type: draw.chance(0.5) ? 'orderedList' : 'bulletList', content };
    }
    case 'quote':
      return {
        type: 'blockquote',
        content: [{ type: 'paragraph', content: [words(), ...number] }],
      };
    case 'table': {
      const columns = draw.between(2, 3);
      const row = (): StoredNode => ({
        type: 'tableRow',
        content: Array.from({ length: columns }, () => ({ type: 'tableCell', content: [line()] })),
      });
      return { type: 'table', content: Array.from({ length: draw.between(1, 2) }, row) };
    }
    case 'code': {
      const text = Array.from({ length: draw.between(1, 3) }, () =>
        draw.words(draw.between(1, 6), 0),
      );
      return {
        type: 'codeBlock',
        attrs: { language: 'text' },
        content: [{ type: 'text', text: text.join('\n') }],
      };
    }
    case 'code mark': {
      const code: StoredNode = {
        type: 'text',
        text: draw.words(draw.between(1, 3), 0),
        marks: [{ type: 'code' }],
      };
      return {
        type: 'paragraph',
        content: [words(), { type: 'text', text: ' ' }, code, ...number],
      };
    }
    default:
      return { type: 'paragraph', content: [words(), ...number] };
  }
}

// A header or footer of one to three styled blocks, the first with the page number; or the
// enclosing scope's, for a section.
function styledRegion(draw: Draw, inherits: boolean) {
  if (inherits && draw.chance(0.3)) return { inherit: true };
  const content = Array.from({ length: draw.between(1, 3) }, (_, at) =>
    regionBlock(draw, at === 0),
  );
  return draw.chance(0.5) ? { content, spacingToContent: draw.pick(REGION_SPACES) } : { content };
}

function randomFootnotes(draw: Draw) {
  return {
    spacingToContent: draw.pick(SPACES),
    entrySpacing: draw.pick(SPACES),
    separator: { enabled: draw.chance(0.8), thickness: draw.pick(['0.5pt', '1px', '2px']) },
    text: { ...textStyle(draw), size: draw.pick(['7pt', '8pt', '9pt', '7.5pt', '10pt', '12pt']) },
  };
}

function randomPage(draw: Draw) {
  const millimetres = () => `${String(draw.between(8, 30))}mm`;
  return {
    size: draw.pick(['A4', 'US Letter', 'A5', 'US Legal', 'A6']),
    orientation: draw.pick(['portrait', 'portrait', 'landscape']),
    margins: {
      top: millimetres(),
      right: millimetres(),
      bottom: millimetres(),
      left: millimetres(),
    },
  };
}

/** The names of the sections template's sections, in order. */
export const SECTION_NAMES = ['part_1', 'part_2', 'part_3'] as const;

function templateSection(draw: Draw, name: string) {
  const named = { name, label: name };
  const paged = draw.chance(0.5) ? { ...named, page: randomPage(draw) } : named;
  const regions = { ...paged, header: styledRegion(draw, true), footer: styledRegion(draw, true) };
  const noted = draw.chance(0.5) ? { ...regions, footnotes: randomFootnotes(draw) } : regions;
  return draw.chance(0.3) ? { ...noted, styles: { paragraph: textStyle(draw) } } : noted;
}

function sectionsTemplate(draw: Draw): TemplateFile {
  const { page, styles } = randomStyles(draw);
  const header = styledRegion(draw, false);
  const footer = styledRegion(draw, false);
  const footnotes = { numbering: draw.pick(['document', 'page']), ...randomFootnotes(draw) };
  const count = draw.between(2, 3);
  const sections = SECTION_NAMES.slice(0, count).map((name) => templateSection(draw, name));
  return {
    formatVersion: 1,
    id: TEMPLATE_ID,
    parent: 'regression-base',
    page,
    styles,
    header,
    footer,
    footnotes,
    sections,
  };
}

const TEMPLATE_ID = 'random-document';

function baseTemplate(draw: Draw): TemplateFile {
  const styles = { paragraph: { alignment: draw.pick(ALIGNMENTS) }, custom: CUSTOM_STYLES };
  return { formatVersion: 1, id: TEMPLATE_ID, parent: 'regression-base', styles };
}

// The blocks shared out between the template's sections, in order, each with at least one.
function sectionsOf(draw: Draw, template: TemplateFile, content: StoredNode[]) {
  const names = (template.sections ?? []).map((section) => section.name);
  const share = Math.floor(content.length / names.length);
  // Each cut near its even share, a few blocks either way, so no section is empty.
  const edges = names.map((_, at) => (at === 0 ? 0 : at * share + draw.between(-5, 5)));
  return names.map((name, at) => ({ name, content: content.slice(edges[at], edges[at + 1]) }));
}

// One seed's numbers, apart for each profile and kind of template.
const seedOf = (seed: number, profile: ProfileName, kind: TemplateKind) =>
  seed * 2_654_435_761 + profile.length * 97 + { base: 0, random: 13, sections: 29 }[kind];

/** The document of a seed, a profile and a kind of template: a title and sixty blocks. */
export function randomDocument(
  seed: number,
  profile: ProfileName,
  kind: TemplateKind,
  blocks = 60,
): RandomDocument {
  const draw = drawer(numbers(seedOf(seed, profile, kind)));
  const shape: Profile = PROFILES[profile];
  const template =
    kind === 'base'
      ? baseTemplate(draw)
      : kind === 'random'
        ? randomTemplate(draw)
        : sectionsTemplate(draw);
  const title: StoredNode = {
    type: 'heading',
    attrs: { id: draw.id(), title: true },
    content: [{ type: 'text', text: `Random ${profile} ${String(seed)}` }],
  };
  const content = [title];
  for (let at = 0; at < blocks; at += 1) content.push(block(draw, shape));
  const file: DocumentFile = {
    formatVersion: 1,
    template: { id: TEMPLATE_ID },
    values: { 'document.title': 'A random title of some length' },
    sections:
      kind === 'sections' ? sectionsOf(draw, template, content) : [{ name: 'body', content }],
  };
  return { file, template };
}
