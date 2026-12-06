// Drawing a list of contents: its title, or what it shows when it lists nothing, then a row per
// entry with its number, text, leader and page, each carrying its level's custom properties; and
// copying rows as their text and page, without their leaders.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { Decoration, EditorView } from 'prosemirror-view';
import type { ContentsDrawn } from '../layout-engine/blocks/types.js';
import type { ContentsLabels } from '../model/contents/contents-labels.js';
import type { CatalogEntry, ContentsListProperties, CustomProperties } from '../model/index.js';
import type { DomAttributes } from '../model/schema/dom-attributes.js';
import { isElement } from '../utils/is-element.js';
import { isBoolean, isFields, isNumber, isString } from '../utils/value-guards.js';
import { chooseEntryWith } from './contents-keys.js';
import { specValueIn } from './decoration-spec.js';

export type { ContentsLabels } from '../model/contents/contents-labels.js';

/** A list of contents' rows, as its block's decoration hands them to its view. */
export interface ContentsRows {
  readonly entries: readonly CatalogEntry[];
  readonly empty: boolean;
  /** Whether the entries show their page numbers. */
  readonly showPage: boolean;
  /** The text between an entry's number and its text, when it has both. */
  readonly separator: string;
  /** Whether the entries are the whole list's, not yet a split part's range of them. */
  readonly whole?: boolean | undefined;
}

// The rows the contents plugin hands a list's view.
const isContentsRows = (value: unknown): value is ContentsRows =>
  isFields(value) && Array.isArray(value.entries) && isBoolean(value.empty);

// The rows' layout the contents plugin hands a list's view.
const isContentsDrawn = (value: unknown): value is ContentsDrawn =>
  isFields(value) && Array.isArray(value.pageWidths) && Array.isArray(value.rows);

// A short hash naming the rows a list draws, so pagination measures it again when they change.
function measureKey(
  node: ProseMirrorNode,
  { rows, labels, leaders, showPage, properties, href, drawn }: Drawing,
): string {
  const text = [
    String(node.attrs.showTitle),
    labels.title,
    labels.empty,
    leaders.map(String).join('|'),
    JSON.stringify(properties),
    String(showPage),
    rows.separator,
    String(rows.empty),
    drawn ? JSON.stringify(drawn) : '',
    ...rows.entries.map(
      (entry, index) =>
        `${String(entry.level)}|${entry.number}|${entry.text}|${String(entry.page)}|${entry.anchor ?? ''}|${entry.target ?? ''}|${entry.heading ? 'h' : ''}|${entry.cites ? (href(entry, index) ?? '') : ''}`,
    ),
  ].join('\n');
  let hash = 0x81_1c_9d_c5;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01_00_01_93);
  }
  return (hash >>> 0).toString(36);
}

/** The rows a list block's decorations hand its view. */
export function rowsIn(decorations: readonly Decoration[]): ContentsRows {
  return (
    specValueIn(decorations, 'contents', isContentsRows) ?? {
      entries: [],
      empty: true,
      showPage: false,
      separator: '',
    }
  );
}

/**
 * The rows a list block shows: a whole list's rows cut to the range of entries the block holds, as
 * a part of a list the pages split takes the decoration of the whole list in the document.
 */
export function partRows(rows: ContentsRows, node: ProseMirrorNode): ContentsRows {
  if (!rows.whole) return rows;
  const start = Number(node.attrs.entryStart) || 0;
  const end = Number.isInteger(node.attrs.entryEnd) ? Number(node.attrs.entryEnd) : undefined;
  if (start === 0 && end === undefined) return rows;
  return { ...rows, entries: rows.entries.slice(start, end), whole: false };
}

/**
 * An element of a drawn list of contents, as data: the editor's view makes it DOM and the pages'
 * layout a printed tree (DOCE-PAGINATION-13.3), so both draw the same list.
 */
export interface ContentsPart {
  readonly tag: 'div' | 'span' | 'a' | 'br';
  readonly attrs: Readonly<Record<string, string>>;
  readonly children: readonly (ContentsPart | string)[];
  /** On a row that takes the reader to its entry: the entry's index in the rows drawn. */
  readonly choose?: number | undefined;
}

const part = (
  tag: ContentsPart['tag'],
  attrs: Readonly<Record<string, string>>,
  children: readonly (ContentsPart | string)[] = [],
): ContentsPart => ({ tag, attrs, children });

const span = (className: string, text: string) => part('span', { class: className }, [text]);

/** What a list draws: its rows, labels, leaders and properties, as data. */
export interface ContentsDrawing {
  readonly rows: ContentsRows;
  readonly labels: ContentsLabels;
  /** Each level's leader character, from level 1, or null for none. */
  readonly leaders: readonly (string | null)[];
  /** The custom properties of the list and of each level's rows, from the template. */
  readonly properties: ContentsListProperties;
  /** Whether the entries show their page numbers. */
  readonly showPage: boolean;
  /**
   * Where the entry at an index of the rows, one that stands for a citation, opens, or null where
   * it opens nowhere.
   */
  readonly href: (entry: CatalogEntry, index: number) => string | null;
  /** The rows as the layout engine laid them out, which the list is drawn on; none without it. */
  readonly drawn?: ContentsDrawn | null | undefined;
}

/** What a list draws in a view, which takes the reader to an entry it chooses. */
export interface Drawing extends ContentsDrawing {
  /** Takes the reader to the entry at an index of the rows the list shows now. */
  readonly navigate: (index: number, event?: MouseEvent) => void;
}

/** How the layout engine laid a list's rows out, as a decoration hands it to the list's view. */
export function drawnIn(decorations: readonly Decoration[]): ContentsDrawn | null {
  return specValueIn(decorations, 'contentsDrawn', isContentsDrawn);
}

// How many times a leader repeats: enough to fill the widest row, as the row clips it on the
// text's side.
const LEADER_LENGTH = 400;

/** Custom properties as a style attribute's declarations. */
export function propertiesStyle(properties: CustomProperties | undefined): string {
  return Object.entries(properties ?? {})
    .map(([name, value]) => `${name}: ${String(value)};`)
    .join(' ');
}

// A row's element and attributes, by what choosing it does: a link that opens a citation where the
// host says, in a new tab; plain text for a citation the host links nowhere and for a group's
// heading; or a link that takes the reader to what the entry names. A choosable row is reached with
// the keys (DOCE-CONTENTS-2.4).
function rowOf(
  entry: CatalogEntry,
  index: number,
  drawing: ContentsDrawing,
): Pick<ContentsPart, 'tag' | 'attrs' | 'choose'> {
  const href = entry.cites ? drawing.href(entry, index) : null;
  const choosable = { tabindex: '-1', 'data-choosable': '' };
  if (href) {
    const attrs = { href, target: '_blank', rel: 'noopener noreferrer', ...choosable };
    return { tag: 'a', attrs };
  }
  if (entry.heading || entry.cites) return { tag: 'div', attrs: {} };
  return { tag: 'div', attrs: { role: 'link', ...choosable }, choose: index };
}

// A text, broken where the layout engine starts its lines when it laid it out, so the browser
// draws the engine's lines and breaks none of its own.
function onLines(
  className: string,
  text: string,
  { tag, starts }: { tag: 'div' | 'span'; starts: readonly number[] | undefined },
): ContentsPart {
  const attrs: DomAttributes = { class: className };
  if (starts) attrs['data-engine-lines'] = 'true';
  if (!starts || starts.length < 2) return part(tag, attrs, [text]);
  const children: (ContentsPart | string)[] = [];
  starts.forEach((start, line) => {
    if (line > 0) children.push(part('br', {}));
    children.push(text.slice(start, starts[line + 1] ?? text.length));
  });
  return part(tag, attrs, children);
}

// A row's number, its separator and its text.
function headOf(entry: CatalogEntry, index: number, drawing: ContentsDrawing): ContentsPart[] {
  const head: ContentsPart[] = [];
  if (entry.number) head.push(span('de-contents__number', entry.number));
  if (entry.number && entry.text && drawing.rows.separator) {
    head.push(span('de-contents__separator', drawing.rows.separator));
  }
  const starts = drawing.drawn?.rows[index];
  head.push(onLines('de-contents__text', entry.text, { tag: 'span', starts }));
  return head;
}

function entryPart(entry: CatalogEntry, index: number, drawing: ContentsDrawing): ContentsPart {
  const row = rowOf(entry, index, drawing);
  const level = entry.level || 1;
  // The page box as wide as the layout engine kept room for (DOCE-PAGINATION-10.11).
  const width = drawing.drawn?.pageWidths[level - 1];
  const style = [
    propertiesStyle(drawing.properties.levels[level - 1]),
    isNumber(width) ? `--de-contents-page-width: ${String(width)}px;` : '',
  ]
    .filter(Boolean)
    .join(' ');
  const attrs: DomAttributes = {
    ...row.attrs,
    class: entry.heading ? 'de-contents__group de-contents__entry' : 'de-contents__entry',
    'data-level': String(level),
  };
  if (style) attrs.style = style;
  if (entry.anchor) attrs.id = entry.anchor;
  // The element a printed row links to (DOCE-CONTENTS-2.10).
  if (entry.target) attrs['data-target'] = entry.target;
  const children: (ContentsPart | string)[] = headOf(entry, index, drawing);
  const character = drawing.leaders[level - 1] ?? null;
  if (character !== null && drawing.showPage) {
    // The leader is drawn from its attribute, so copying the row leaves it out; the space keeps
    // the text and the page apart in what is copied.
    const leader = character.repeat(Math.ceil(LEADER_LENGTH / character.length));
    children.push(
      part('span', { class: 'de-contents__leader', 'data-leader': leader, 'aria-hidden': 'true' }, [
        ' ',
      ]),
    );
  } else if (drawing.showPage) children.push(' ');
  if (drawing.showPage && !entry.heading)
    children.push(span('de-contents__page', String(entry.page)));
  return { tag: row.tag, attrs, children, choose: row.choose };
}

/**
 * A list's title, or what it shows when it lists nothing, then its rows, as data; the first row
 * the keys reach is in the tab order.
 */
export function contentsParts(node: ProseMirrorNode, drawing: ContentsDrawing): ContentsPart[] {
  const { rows } = drawing;
  const parts: ContentsPart[] = [];
  if (node.attrs.showTitle !== false) {
    const title = drawing.drawn?.title;
    parts.push(onLines('de-contents__title', drawing.labels.title, { tag: 'div', starts: title }));
    if (rows.empty) {
      const empty = drawing.drawn?.empty;
      parts.push(
        onLines('de-contents__empty', drawing.labels.empty, { tag: 'div', starts: empty }),
      );
    }
  }
  let first = true;
  for (const [index, entry] of rows.entries.entries()) {
    const row = entryPart(entry, index, drawing);
    if (first && row.attrs['data-choosable'] !== undefined) {
      first = false;
      parts.push({ ...row, attrs: { ...row.attrs, tabindex: '0' } });
    } else parts.push(row);
  }
  return parts;
}

// A part as DOM, a row that takes the reader somewhere choosable with a click and the keys.
function partElement(
  { tag, attrs, children, choose }: ContentsPart,
  navigate: (index: number, event?: MouseEvent) => void,
): HTMLElement {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
  element.append(
    ...children.map((child) => (isString(child) ? child : partElement(child, navigate))),
  );
  if (attrs['data-choosable'] !== undefined) {
    chooseEntryWith(
      element,
      choose === undefined ? null : (event?: MouseEvent) => navigate(choose, event),
    );
    element.tabIndex = Number(attrs.tabindex);
  }
  return element;
}

/** Draws a list's rows, unless it already shows them. */
export function draw(dom: HTMLElement, node: ProseMirrorNode, drawing: Drawing) {
  const key = measureKey(node, drawing);
  if (dom.dataset.deMeasureKey === key) return;
  const parts = contentsParts(node, drawing).map((each) => partElement(each, drawing.navigate));
  const style = propertiesStyle(drawing.properties.list);
  if (style) dom.setAttribute('style', style);
  else dom.removeAttribute('style');
  dom.replaceChildren(...parts);
  dom.dataset.deMeasureKey = key;
}

// A row's text as it reads: its number, separator, text and page, those it shows.
function rowText(row: Element): string {
  const parts = row.querySelectorAll(
    '.de-contents__number, .de-contents__separator, .de-contents__text, .de-contents__page',
  );
  return [...parts].flatMap((part) => part.textContent.trim() || []).join(' ');
}

/**
 * Copies the rows a selection in a list holds as their number, text and page, one space apart,
 * one row a line, without their leaders; false for a selection that does not start in a list.
 */
export function copyRows(view: EditorView, event: ClipboardEvent): boolean {
  const selection = view.dom.ownerDocument.getSelection();
  const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
  const start = range?.startContainer;
  const element = isElement(start) ? start : start?.parentElement;
  if (!range || range.collapsed || !element?.closest('.de-contents') || !event.clipboardData) {
    return false;
  }
  const lines = [...view.dom.querySelectorAll('.de-contents__entry')].flatMap((row) =>
    range.intersectsNode(row) ? [rowText(row)] : [],
  );
  if (!lines.length) return false;
  event.clipboardData.setData('text/plain', lines.join('\n'));
  event.preventDefault();
  return true;
}
