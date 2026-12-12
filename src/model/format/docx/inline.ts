// Inline content as Word's runs: text in its formats, links, line breaks, math as its source,
// footnote references, abbreviations, mentions, signers' names, page fields and variables, each run inside the
// ranges of the comments that mark it. Suggestions are left out by the writers' rule.

import { isMissing, isString } from '../../../utils/value-guards.js';
import { safeHref } from '../../schema/dom-attributes.js';
import { signatureVectorOf } from '../../signature-vector.js';
import { type StoredMark, storedMathSource, type StoredNode } from '../document-format.js';
import { isLeftOut, writtenFormats } from '../left-out.js';
import { getVariableValue } from '../writer-values.js';
import { bookmarkName, linkTarget, referenceTarget } from './bookmarks.js';
import { commentEnds, commentStarts, withoutComments } from './comments.js';
import { officeMath } from './equations.js';
import { pictureRun, signaturePictureRun } from './pictures.js';
import { escapeXml, toWordFont } from './word-xml.js';
import { linkId, type Writing } from './writing.js';

// A text mark's run properties, in the order Word reads them; code's are its character style's.
const MARK_PROPERTIES: readonly (readonly [string, string])[] = [
  ['bold', '<w:b/><w:bCs/>'],
  ['italic', '<w:i/><w:iCs/>'],
  ['strike', '<w:strike/>'],
  ['underline', '<w:u w:val="single"/>'],
  ['superscript', '<w:vertAlign w:val="superscript"/>'],
  ['subscript', '<w:vertAlign w:val="subscript"/>'],
];

const text = <V>(value: V): string => (isString(value) ? value : '');

// Text as a run's content: a tab and a line break in it as Word's own, which the editor shows as
// such, and the rest as text.
function runContent(value: string): string {
  return value
    .split(/(\t|\r\n|\n|\r)/)
    .map((part, index) => {
      if (index % 2 === 0) return part ? `<w:t xml:space="preserve">${escapeXml(part)}</w:t>` : '';
      return part === '\t' ? '<w:tab/>' : '<w:br/>';
    })
    .join('');
}

/** A run of text, with its run properties. */
export const run = (value: string, properties = ''): string =>
  `<w:r>${properties ? `<w:rPr>${properties}</w:rPr>` : ''}${runContent(value) || '<w:t xml:space="preserve"></w:t>'}</w:r>`;

/** A run in a character style. */
export const styledRun = (value: string, style: string): string =>
  run(value, `<w:rStyle w:val="${style}"/>`);

// A run's properties for its marks, in a style when it has one. Inline code is in the inline code
// style, or a link's, and in the code's font, which a reader knows code by.
function markProperties(marks: readonly StoredMark[], writing: Writing, style = ''): string {
  const types = new Set(marks.map((mark) => mark.type));
  const own = MARK_PROPERTIES.flatMap(([type, xml]) => (types.has(type) ? [xml] : []));
  // A subscript and a superscript cannot both apply; the first in the order wins.
  const shift = own.findIndex((xml) => xml.startsWith('<w:vertAlign'));
  const kept = own.filter((xml, index) => !xml.startsWith('<w:vertAlign') || index === shift);
  const code = types.has('code');
  const font = code ? codeFont(writing) : '';
  const named = style || (code ? 'InlineCode' : '');
  return (named ? `<w:rStyle w:val="${named}"/>` : '') + font + kept.join('');
}

// The code font as a run's fonts.
function codeFont(writing: Writing): string {
  const family = escapeXml(toWordFont(writing.counting.styles.codeBlock?.font) ?? 'Courier New');
  return `<w:rFonts w:ascii="${family}" w:hAnsi="${family}" w:cs="${family}"/>`;
}

// Letters of scripts written right to left, such as Hebrew and Arabic.
const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/u;

// A text node's run, in a hyperlink when it links to an address a link may hold: to the bookmark
// of an element of the document for a `#id` link or a reference to one, else to its address. A
// run of right-to-left letters is marked so, as Word marks it.
function textRun(node: StoredNode, writing: Writing): string {
  const marks = writtenFormats(node, writing.suggestions);
  const value = text(node.text);
  const direction = RIGHT_TO_LEFT.test(value) ? '<w:rtl/>' : '';
  const link = marks.find((mark) => mark.type === 'link');
  const target = link
    ? linkTarget(link)
    : referenceTarget(marks.find((mark) => mark.type === 'reference'));
  if (target) {
    if (!writing.bookmarks.targets.has(target))
      return run(value, markProperties(marks, writing) + direction);
    const shown = run(value, markProperties(marks, writing, link ? 'Hyperlink' : '') + direction);
    return `<w:hyperlink w:anchor="${escapeXml(bookmarkName(target))}">${shown}</w:hyperlink>`;
  }
  const stored = link?.attrs?.href;
  const href = safeHref(isString(stored) ? stored : null);
  if (href === null) return run(value, markProperties(marks, writing) + direction);
  writing.links.push(href);
  const shown = run(value, markProperties(marks, writing, 'Hyperlink') + direction);
  return `<w:hyperlink r:id="${linkId(writing.links.length)}">${shown}</w:hyperlink>`;
}

const field = (instruction: string, shown: string) =>
  `<w:fldSimple w:instr=" ${instruction} ">${run(shown)}</w:fldSimple>`;

const PAGE_FIELDS = new Map([
  ['page.current', 'PAGE'],
  ['page.total', 'NUMPAGES'],
]);

// A variable: a page field for the page's number and count, else its value in a content control
// tagged with its key, so a reader finds the variable again; empty with no value, as the editor
// shows it.
function variableRun(node: StoredNode, writing: Writing): string {
  const key = text(node.attrs?.key);
  const page = PAGE_FIELDS.get(key);
  if (page) return field(page, '1');
  const value = getVariableValue(node, writing.values, writing.storedValues);
  // A blank placeholder differs from a fixed empty result when the document is read back.
  const placeholder = value === null ? '<w:showingPlcHdr/>' : '';
  const tag = `<w:sdtPr><w:tag w:val="${escapeXml(`variable:${key}`)}"/>${placeholder}</w:sdtPr>`;
  return `<w:sdt>${tag}<w:sdtContent>${run(value ?? '')}</w:sdtContent></w:sdt>`;
}

function footnoteRun(node: StoredNode, writing: Writing): string {
  // A footnote's runs are in the footnotes part, which names its links by its own relationships;
  // the comments on its text are around its reference (`createWordComments`).
  writing.footnotes.push(
    inlines(node.content, {
      ...writing,
      links: writing.footnoteLinks,
      media: writing.footnoteMedia,
      comments: withoutComments(writing.comments),
    }),
  );
  const id = String(writing.footnotes.length);
  return `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="${id}"/></w:r>`;
}

// A signature as the signer's name on a line to sign on, underlined as the editor draws it; an
// unnamed one as the line alone. A signed one's strokes stand above the name as a picture, as the
// editor draws them; strokes the host draws no picture of are reported left out.
function signatureRun(node: StoredNode, writing: Writing): string {
  const name = text(node.attrs?.label).trim();
  const line = run(name || '\u00a0'.repeat(24), '<w:u w:val="single"/>');
  if (isMissing(node.attrs?.vector)) return line;
  const drawing = signaturePictureRun(signatureVectorOf(node), name, writing);
  if (drawing) return `${drawing}<w:r><w:br/></w:r>${line}`;
  writing.leftOut({ type: 'signature', reason: 'image-unavailable' });
  return line;
}

function abbreviationRun(node: StoredNode): string {
  const { abbreviation, expansion, display } = node.attrs ?? {};
  return run(
    display === 'short' ? text(abbreviation) : `${text(expansion)} (${text(abbreviation)})`,
  );
}

// A node the writer does not know, as its content; one with none is reported as left out.
function unknownRuns(node: StoredNode, writing: Writing): string {
  if (!node.content) writing.leftOut({ type: node.type, reason: 'unknown' });
  return inlines(node.content, writing);
}

function inlineRuns(node: StoredNode, writing: Writing): string {
  switch (node.type) {
    case 'text':
      return textRun(node, writing);
    case 'lineBreak':
      return '<w:r><w:br/></w:r>';
    case 'math':
      return officeMath(storedMathSource(node));
    case 'footnote':
      return footnoteRun(node, writing);
    case 'abbreviation':
      return abbreviationRun(node);
    case 'mention':
      return run(`@${text(node.attrs?.label)}`);
    case 'signature':
      return signatureRun(node, writing);
    case 'variable':
      return variableRun(node, writing);
    case 'image':
      return pictureRun(node, writing);
    case 'embed_inline':
      // An inline embed is written as the text it shows, in the text style around it.
      return textRun({ ...node, type: 'text', text: text(node.attrs?.text) }, writing);
    default:
      return unknownRuns(node, writing);
  }
}

/** Inline content as runs, inside the ranges of the comments that mark it. */
export function inlines(content: readonly StoredNode[] | undefined, writing: Writing): string {
  return (content ?? [])
    .filter((node) => !isLeftOut(node, writing.suggestions))
    .map(
      (node) =>
        commentStarts(writing.comments, node) +
        inlineRuns(node, writing) +
        commentEnds(writing.comments, node),
    )
    .join('');
}
