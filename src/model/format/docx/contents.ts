// Lists of contents as Word's: each list's title, then its entries as the editor shows them, each
// numbered and linked to the bookmark of what it names, in Word's own entry styles. A table of
// contents, and a list of the figures, tables or code a caption style marks, stand inside a field
// that Word fills in again, page numbers and all, when it updates the document's fields; the other
// lists, which Word cannot build, are their entries alone.

import { isString } from '../../../utils/value-guards.js';
import { type ContentsLabels, contentsLabels } from '../../contents/contents-labels.js';
import {
  type CatalogEntry,
  type ContentsKind,
  DEFAULT_CONTENTS_KINDS,
  type DocumentCatalog,
} from '../../contents/document-catalog.js';
import type { StoredNode } from '../document-format.js';
import { bookmarkName } from './bookmarks.js';
import { paragraph, styled } from './paragraphs.js';
import { escapeXml } from './word-xml.js';
import type { Writing } from './writing.js';

/** What the writer knows of a document's lists of contents. */
export interface WordContents {
  /** Each kind of list's entries in the document, as the editor counts them. */
  readonly catalog: DocumentCatalog;
  /** The host's words for each kind of list, over the defaults. */
  readonly labels: Readonly<Record<string, Partial<ContentsLabels>>>;
}

/** The style of a table of contents' entries at each level, and of every other list's. */
const contentsEntryStyle = (key: string, level: number): string =>
  key === 'toc' ? `TOC${String(Math.max(1, Math.min(6, level)))}` : 'TableofFigures';

// The caption style each list of captioned objects is built from by Word, by its name.
const CAPTION_STYLE_NAMES = new Map<string, string>([
  ['figures', 'caption'],
  ['tables', 'Table Caption'],
  ['codeBlocks', 'Code Caption'],
]);

const text = <V>(value: V): string => (isString(value) ? value : '');

// The field instruction Word builds a list again by: the heading levels a table of contents shows,
// or the caption style a list of objects lists; none for a list Word cannot build.
function instructionOf(key: string, depth: number): string | null {
  if (key === 'toc') return ` TOC \\o "1-${String(depth)}" \\h \\z \\u `;
  const caption = CAPTION_STYLE_NAMES.get(key);
  return caption ? ` TOC \\h \\z \\t "${caption},1" ` : null;
}

// The groups a list shows, from its stored filter; null for every group.
function shownGroups(node: StoredNode): ReadonlySet<string> | null {
  const filter = text(node.attrs?.referenceFilter).trim();
  return filter ? new Set(filter.split(',').map((group) => group.trim())) : null;
}

/** A row of a list: an entry, or the heading over a group of them. */
interface Row {
  readonly entry: CatalogEntry;
  readonly heading?: string | undefined;
}

// The default kinds of list, by key.
const KINDS: ReadonlyMap<string, ContentsKind> = new Map(Object.entries(DEFAULT_CONTENTS_KINDS));

// The rows a list shows: its kind's entries down to its depth, in the groups it shows, each group
// under its heading where its labels name one, as the editor lists them.
function rowsOf(
  node: StoredNode,
  list: { key: string; depth: number },
  contents: WordContents,
): Row[] {
  const { key, depth } = list;
  const grouped = KINDS.get(key)?.group !== undefined;
  const labels = contentsLabels(key, contents.labels);
  const shown = shownGroups(node);
  const rows: Row[] = [];
  let current: string | null = null;
  for (const entry of contents.catalog[key] ?? []) {
    if (entry.level > depth) continue;
    const group = entry.group ?? '';
    if (grouped && shown && !shown.has(group)) continue;
    const heading = labels.groups?.[group];
    if (grouped && group !== current && heading) rows.push({ entry, heading });
    current = group;
    rows.push({ entry });
  }
  return rows;
}

// A row's paragraph: its number, the kind's separator and its text, linked to what it names.
function rowParagraph(row: Row, key: string, writing: Writing): string {
  const { entry } = row;
  const style = contentsEntryStyle(key, entry.level);
  if (row.heading !== undefined) {
    return paragraph(run(row.heading, '<w:b/><w:bCs/>'), styled(style));
  }
  // A table of contents' number stands a space before its text, as in its own column in the editor.
  const separator = KINDS.get(key)?.separator ?? ' ';
  const shown =
    entry.number && entry.text
      ? `${entry.number}${separator}${entry.text}`
      : entry.number || entry.text;
  const target = entry.target && writing.bookmarks.targets.has(entry.target) ? entry.target : null;
  const runs = target
    ? `<w:hyperlink w:anchor="${escapeXml(bookmarkName(target))}">${run(shown)}</w:hyperlink>`
    : run(shown);
  return paragraph(runs, styled(style));
}

const run = (value: string, properties = '') =>
  `<w:r>${properties ? `<w:rPr>${properties}</w:rPr>` : ''}<w:t xml:space="preserve">${escapeXml(value)}</w:t></w:r>`;

// The field's start, before the first paragraph's runs, and its end, after the last's.
const fieldStart = (instruction: string) =>
  `<w:r><w:fldChar w:fldCharType="begin" w:dirty="true"/></w:r><w:r><w:instrText xml:space="preserve">${escapeXml(instruction)}</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>`;
const FIELD_END = '<w:r><w:fldChar w:fldCharType="end"/></w:r>';

// Paragraphs inside a field: its start opens the first's runs and its end closes the last's.
function inField(paragraphs: readonly string[], instruction: string): string {
  const all = paragraphs.length ? [...paragraphs] : ['<w:p></w:p>'];
  const first = all[0] ?? '';
  const opened = /^<w:p>(<w:pPr>.*?<\/w:pPr>)?/.exec(first)?.[0] ?? '<w:p>';
  all[0] = opened + fieldStart(instruction) + first.slice(opened.length);
  const last = all.at(-1) ?? '';
  all[all.length - 1] = `${last.slice(0, -'</w:p>'.length)}${FIELD_END}</w:p>`;
  return all.join('');
}

/**
 * A list of contents: its title, then its rows, or what it shows when it lists nothing, inside the
 * field Word builds it by where Word can; a list of a kind the writer does not know is left out
 * and reported.
 */
export function writeContents(node: StoredNode, writing: Writing): string {
  const key = text(node.attrs?.kind) || 'toc';
  const contents = writing.contents;
  if (!Object.hasOwn(DEFAULT_CONTENTS_KINDS, key) || !contents) {
    writing.leftOut({ type: 'contents', reason: 'unknown' });
    return '';
  }
  const depth = key === 'toc' ? Math.max(1, Math.min(6, Number(node.attrs?.depth) || 6)) : 6;
  const labels = contentsLabels(key, contents.labels);
  const title = paragraph(run(labels.title), styled('TOCHeading'));
  const rows = rowsOf(node, { key, depth }, contents).map((row) => rowParagraph(row, key, writing));
  const body = rows.length
    ? rows
    : [paragraph(run(labels.empty), styled(contentsEntryStyle(key, 1)))];
  const instruction = instructionOf(key, depth);
  return title + (instruction ? inField(body, instruction) : body.join(''));
}
