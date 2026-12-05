// A paragraph's runs read into stored inline content: text with its bold, italic, underline,
// strike, superscript, subscript and code marks, line and page breaks, tabs and symbols, links,
// tracked insertions and deletions, comment ranges, footnotes, images, fields (`docx-fields.ts`)
// and variables.
// Formatting the stored format keeps in the template, such as fonts, sizes and colors, is left
// out with a warning; so is the result of a field it has no node for, which stays as text.

import type { StoredMark, StoredNode } from '../../model/format/document-format.js';
import { isString } from '../../utils/value-guards.js';
import type { ImportWarnings } from '../import-warnings.js';
import { joinText, textNode, withMark } from '../stored-inline.js';
import {
  childElement,
  childElements,
  childValue,
  findElement,
  type XmlElement,
} from '../xml-read.js';
import type { OutputBudget } from './docx-checks.js';
import { readDrawing } from './docx-drawing.js';
import {
  CAPTION_LABEL_MARK,
  endField,
  type Field,
  fieldChar,
  fieldMark,
  inHiddenField,
  linkMark,
} from './docx-fields.js';
import { mathNodes } from './docx-math.js';
import type { DocxNumbering } from './docx-numbering.js';
import type { DocxPart } from './docx-package.js';
import { type RunText, runTextOf, scriptOf, shownText, symbolCharacter } from './docx-run-text.js';
import { type DocxStyles, isOn } from './docx-styles.js';
import { symbolFont } from './docx-symbols.js';

/** What reading a part needs: the part, the document's styles and notes, and the state that runs on from one paragraph to the next. */
export interface DocxReading {
  readonly part: DocxPart;
  readonly styles: DocxStyles;
  readonly numbering: DocxNumbering;
  readonly warnings: ImportWarnings;
  /** A footnote's or endnote's text as inline content; null when the document has no such note. */
  readonly note: (kind: 'footnote' | 'endnote', id: string) => StoredNode[] | null;
  /** The comment mark of the thread a comment belongs to; null for an unknown comment. */
  readonly commentMark: (id: string) => StoredMark | null;
  /** The suggestion mark of a tracked change (`w:ins`, `w:del`, `w:moveTo`, `w:moveFrom`). */
  readonly changeMark: (kind: 'insertion' | 'deletion', change: XmlElement) => StoredMark;
  /**
   * The comments whose ranges are open, the fields being read, which may span paragraphs, and
   * whether the paragraph being read is part of a table of contents.
   */
  readonly open: { comments: string[]; fields: Field[]; contents?: boolean; run?: RunText };
  /** Whether tracked changes and comments are kept as suggestions and comment marks. */
  readonly keepsReview: boolean;
  /** What the reading has made so far, which every run's content is counted against. */
  readonly budget: OutputBudget;
}

// Monospace fonts by name: the usual ones, and any named as a mono or monospace face.
const MONOSPACE =
  /^(courier( new)?|consolas|menlo|monaco|lucida console|source code pro|fira code|cascadia (code|mono)|.+ mono|monospace)$/i;

// The character style the writer sets inline code in, whatever its font.
const INLINE_CODE = 'InlineCode';
const EDGE_SPACE = /^[ \t\r\n]+|[ \t\r\n]+$/g;

// The run properties that turn a mark on, and the character styles that mean the same.
const TOGGLES: readonly (readonly [string, readonly string[], string | null])[] = [
  ['bold', ['w:b'], 'Strong'],
  ['italic', ['w:i'], 'Emphasis'],
  ['underline', ['w:u'], null],
  ['strike', ['w:strike', 'w:dstrike'], null],
];

// Warnings for the formatting a run sets that the stored format keeps in the template.
function warnFormatting(rPr: XmlElement | null, reading: DocxReading): void {
  const color = childValue(rPr, 'w:color');
  if (color && !/^(auto|000000)$/i.test(color))
    reading.warnings.add('formatting-left-out', 'color');
  if (childElement(rPr, 'w:highlight') || childElement(rPr, 'w:shd'))
    reading.warnings.add('formatting-left-out', 'highlight');
  const font = childValue(rPr, 'w:rFonts', 'w:ascii');
  const code = childValue(rPr, 'w:rStyle') === INLINE_CODE;
  if (font && !code && !MONOSPACE.test(font) && !symbolFont(font))
    reading.warnings.add('formatting-left-out', 'font');
  // Raised or lowered text in a size of its own is a script, its size the script's.
  const raised = Number(childValue(rPr, 'w:position') ?? 0);
  if (raised && !childElement(rPr, 'w:sz')) reading.warnings.add('formatting-left-out', 'position');
  if (childElement(rPr, 'w:sz') && !raised) reading.warnings.add('formatting-left-out', 'size');
  if (isOn(childElement(rPr, 'w:smallCaps')))
    reading.warnings.add('formatting-left-out', 'small capitals');
}

// The marks a run's properties give.
function runMarks(rPr: XmlElement | null, reading: DocxReading): StoredMark[] {
  const style = childValue(rPr, 'w:rStyle');
  const marks: StoredMark[] = TOGGLES.flatMap(([type, names, named]) => {
    const direct = names.map((name) => childElement(rPr, name));
    const on = direct.some(Boolean) ? direct.some(isOn) : !!named && style === named;
    return on ? [{ type }] : [];
  });
  const align = childValue(rPr, 'w:vertAlign') ?? scriptOf(rPr);
  if (align === 'superscript' || align === 'subscript') marks.push({ type: align });
  const font = childValue(rPr, 'w:rFonts', 'w:ascii') ?? reading.styles.fontOf(style);
  if ((font && MONOSPACE.test(font)) || style === INLINE_CODE) marks.push({ type: 'code' });
  warnFormatting(rPr, reading);
  return marks;
}

const SYMBOLS = {
  'w:tab': '\t',
  'w:noBreakHyphen': '‑',
  'w:softHyphen': '­',
} satisfies Readonly<Record<string, string>>;

type RunChildReader = (
  element: XmlElement,
  reading: DocxReading,
  marks: StoredMark[],
) => StoredNode[];

// Text, its edge white space dropped unless it is preserved (`xml:space="preserve"`), as Word does.
const text: RunChildReader = (element, reading, marks) => {
  const all = element.children.filter((child) => isString(child)).join('');
  const raw = element.attrs['xml:space'] === 'preserve' ? all : all.replaceAll(EDGE_SPACE, '');
  return [textNode(shownText(raw, reading.open.run, reading.warnings), marks)];
};

// A review range applies to the run's non-text content just as it does to its text.
const reviewAttrs = (marks: readonly StoredMark[]) => {
  const review = marks.filter(
    ({ type }) => type === 'comment' || type === 'deletion' || type === 'insertion',
  );
  return review.length ? { marks: review } : {};
};

const breakOf: RunChildReader = (element, _reading, marks) => {
  if (element.attrs['w:type'] === 'page') return [{ type: 'pageBreak' }];
  // A column break, which the stored format has no columns for, parts the text as a line break.
  return [{ type: 'lineBreak', ...reviewAttrs(marks) }];
};

// A symbol by its font and character code; one with no character gives nothing.
const symbol: RunChildReader = (element, reading, marks) => {
  const character = symbolCharacter(element, reading.warnings);
  return character === null ? [] : [textNode(character, marks)];
};

const noteReference: RunChildReader = (element, reading, marks) => {
  const kind = element.name === 'w:footnoteReference' ? 'footnote' : 'endnote';
  const content = reading.note(kind, element.attrs['w:id'] ?? '');
  if (!content) return [];
  const note = { type: 'footnote', ...reviewAttrs(marks) };
  return [content.length ? { ...note, content } : note];
};

// A drawing: its picture; else a text box's text, its paragraphs parted by line breaks; else a
// placeholder naming what was left out, so the reader sees where it was.
const drawing: RunChildReader = (element, reading) => {
  const shown = readDrawing(element, reading);
  if ('node' in shown) return [shown.node];
  if (shown.kind === 'none') return [];
  const box = findElement(element, 'w:txbxContent');
  if (box) {
    return childElements(box, 'w:p').flatMap((p, index) => [
      ...(index > 0 ? [{ type: 'lineBreak' }] : []),
      ...readInlineContent(p, reading),
    ]);
  }
  return [textNode(`[${shown.kind}]`, [])];
};

const RUN_CHILDREN: ReadonlyMap<string, RunChildReader> = new Map(
  Object.entries({
    'w:t': text,
    'w:delText': text,
    'w:instrText': (element, reading) => {
      const field = reading.open.fields.at(-1);
      if (field) field.instruction += element.children.join('');
      return [];
    },
    'w:fldChar': (element, reading) => fieldChar(element, reading),
    'w:br': breakOf,
    'w:cr': breakOf,
    'w:sym': symbol,
    'w:footnoteReference': noteReference,
    'w:endnoteReference': noteReference,
    'w:drawing': drawing,
    'w:pict': drawing,
    'w:object': (element, reading, marks) => {
      // An embedded object shows its preview picture when it has one.
      const preview = findElement(element, 'v:imagedata') ? drawing(element, reading, marks) : [];
      reading.warnings.add('content-left-out', 'embedded object');
      return preview.length ? preview : [textNode('[embedded object]', [])];
    },
    'mc:AlternateContent': (element, reading, marks) => alternative(element, reading, marks),
    'w:ruby': (element, reading, marks) => ruby(element, reading, marks),
    ...Object.fromEntries(
      Object.entries(SYMBOLS).map(([name, value]): [string, RunChildReader] => [
        name,
        (_element, _reading, marks) => [textNode(value, marks)],
      ]),
    ),
  } satisfies Record<string, RunChildReader>),
);

/**
 * Nothing for an element the reader does not read, with a `content-left-out` warning naming it
 * when it holds text, so no text is lost without a word.
 */
export function leaveOut(element: XmlElement, reading: Pick<DocxReading, 'warnings'>): [] {
  if (['w:t', 'w:delText', 'm:t'].some((name) => findElement(element, name)))
    reading.warnings.add('content-left-out', element.name);
  return [];
}

// One child of a run.
function runChild(element: XmlElement, reading: DocxReading, marks: StoredMark[]): StoredNode[] {
  const read = RUN_CHILDREN.get(element.name);
  if (!read) return leaveOut(element, reading);
  if (element.name === 'w:fldChar' || element.name === 'w:instrText')
    return read(element, reading, marks);
  if (inHiddenField(reading)) return [];
  // Field boundaries can occur between any two children of this run.
  for (const field of reading.open.fields) {
    const link = field.result ? fieldMark(field, reading) : null;
    if (link) marks = withMark(marks, link);
  }
  return read(element, reading, marks);
}

// Alternative content: its first choice, or its fallback when the choice shows nothing but a
// placeholder and the fallback has a picture, as a chart's or shape's fallback often does.
function alternative(element: XmlElement, reading: DocxReading, marks: StoredMark[]): StoredNode[] {
  const choice = readRunContent(childElement(element, 'mc:Choice'), reading, marks);
  const fallback = childElement(element, 'mc:Fallback');
  const placeholder = choice.length === 1 && /^\[.*\]$/.test(choice[0]?.text ?? '');
  if ((choice.length && !placeholder) || !fallback) return choice;
  const pictures = readRunContent(fallback, reading, marks).filter((node) => node.type === 'image');
  return pictures.length ? pictures : choice;
}

// Ruby: its base text, read as the run's; the annotation above it is left out with a warning.
function ruby(element: XmlElement, reading: DocxReading, marks: StoredMark[]): StoredNode[] {
  if (findElement(childElement(element, 'w:rt'), 'w:t'))
    reading.warnings.add('content-left-out', 'ruby text');
  return readInlineContent(childElement(element, 'w:rubyBase'), reading, marks);
}

function readRunContent(
  element: XmlElement | null,
  reading: DocxReading,
  marks: StoredMark[],
): StoredNode[] {
  return childElements(element).flatMap((child) => runChild(child, reading, marks));
}

// A run, in the marks around it, its own and the open comments'.
function readRun(run: XmlElement, reading: DocxReading, around: StoredMark[]): StoredNode[] {
  let marks = around;
  if (reading.styles.isCaptionLabel(childValue(childElement(run, 'w:rPr'), 'w:rStyle'))) {
    marks = withMark(marks, { type: CAPTION_LABEL_MARK, attrs: { label: '' } });
  }
  for (const mark of runMarks(childElement(run, 'w:rPr'), reading)) marks = withMark(marks, mark);
  for (const id of reading.open.comments) {
    const mark = reading.commentMark(id);
    if (mark) marks = withMark(marks, mark);
  }
  const shown = runTextOf(childElement(run, 'w:rPr'));
  if (shown.hidden) return hiddenRun(run, reading);
  // A text box in the run reads runs of its own, so the run's own showing is put back after.
  const outer = reading.open.run;
  reading.open.run = shown;
  const content = readRunContent(run, reading, marks);
  if (outer) reading.open.run = outer;
  else delete reading.open.run;
  reading.budget.charge(content);
  return content;
}

// A hidden run: its field characters read, since a field may run through it, and its text left
// out with a warning.
function hiddenRun(run: XmlElement, reading: DocxReading): StoredNode[] {
  if (findElement(run, 'w:t')) reading.warnings.add('content-left-out', 'hidden text');
  for (const child of childElements(run)) {
    if (child.name === 'w:fldChar' || child.name === 'w:instrText') runChild(child, reading, []);
  }
  return [];
}

function hyperlinkMark(element: XmlElement, reading: DocxReading): StoredMark | null {
  const id = element.attrs['r:id'];
  if (id) {
    const relationship = reading.part.relationships.get(id);
    return relationship?.external ? linkMark(relationship.target, reading) : null;
  }
  const anchor = element.attrs['w:anchor'];
  return anchor ? linkMark(`#${anchor}`, reading) : null;
}

// A content control: a variable the writer tagged, or the content it holds.
function contentControl(
  element: XmlElement,
  reading: DocxReading,
  marks: StoredMark[],
): StoredNode[] {
  const tag = childValue(childElement(element, 'w:sdtPr'), 'w:tag') ?? '';
  const variable = /^variable:(.+)$/.exec(tag);
  if (variable) return [{ type: 'variable', attrs: { key: variable[1] } }];
  return readInlineContent(childElement(element, 'w:sdtContent'), reading, marks);
}

const CONTAINERS = new Set(['w:smartTag', 'w:customXml', 'w:bdo', 'w:dir']);

// Tracked changes: text inserted or moved here, and text deleted or moved away.
const CHANGES = new Map<string, 'insertion' | 'deletion'>([
  ['w:ins', 'insertion'],
  ['w:moveTo', 'insertion'],
  ['w:del', 'deletion'],
  ['w:moveFrom', 'deletion'],
]);

// A tracked change: a suggestion when the review is kept; else accepted, its insertion plain text
// and its deletion gone.
function trackedChange(
  element: XmlElement,
  change: 'insertion' | 'deletion',
  { reading, marks }: { reading: DocxReading; marks: StoredMark[] },
): StoredNode[] {
  if (reading.keepsReview) {
    return readInlineContent(
      element,
      reading,
      withMark(marks, reading.changeMark(change, element)),
    );
  }
  reading.warnings.add('review-left-out', 'tracked change');
  return change === 'insertion' ? readInlineContent(element, reading, marks) : [];
}

// One child of a paragraph or of an inline container.
function inlineChild(element: XmlElement, reading: DocxReading, marks: StoredMark[]): StoredNode[] {
  const { name } = element;
  if (name === 'w:r') return readRun(element, reading, marks);
  if (name === 'w:hyperlink') {
    const link = hyperlinkMark(element, reading);
    return readInlineContent(element, reading, link ? withMark(marks, link) : marks);
  }
  const change = CHANGES.get(name);
  if (change) return trackedChange(element, change, { reading, marks });
  if (name === 'w:commentRangeStart' && reading.keepsReview)
    reading.open.comments.push(element.attrs['w:id'] ?? '');
  if (name === 'w:commentRangeEnd') {
    reading.open.comments = reading.open.comments.filter((id) => id !== element.attrs['w:id']);
  }
  if (name === 'w:sdt') return contentControl(element, reading, marks);
  if (name === 'w:fldSimple') return simpleField(element, reading, marks);
  if (name === 'm:oMath' || name === 'm:oMathPara')
    return mathNodes(element, reading.warnings, marks);
  return CONTAINERS.has(name)
    ? readInlineContent(element, reading, marks)
    : leaveOut(element, reading);
}

function simpleField(element: XmlElement, reading: DocxReading, marks: StoredMark[]): StoredNode[] {
  reading.open.fields.push({ instruction: element.attrs['w:instr'] ?? '', result: true });
  const result = readInlineContent(element, reading, marks);
  return [...result, ...endField(reading)];
}

/** The inline content of a paragraph or inline container, in the marks around it. */
export function readInlineContent(
  element: XmlElement | null,
  reading: DocxReading,
  marks: StoredMark[] = [],
): StoredNode[] {
  return joinText(childElements(element).flatMap((child) => inlineChild(child, reading, marks)));
}
