// How a block of a version reads for a comparison: its text, the text its writer wrote apart from
// what the document generates (a reference's text, a variable's value, a script's output, a
// footnote's number), the targets its links and references point to, its formatting and the
// containers it sits in (lists, tables, quotes). Each is compared on its own, so a changed target,
// a changed container and a generated value that changed alone are told apart from an edit.

import type { Attrs, Mark, Node as ProseMirrorNode, ResolvedPos } from 'prosemirror-model';
import { CAPTION_HOLDER_TYPES, CAPTION_TYPES } from '../model/schema/caption-content.js';
import { isStructureNode } from '../model/schema/document-structure.js';
import { isString } from '../utils/value-guards.js';
import { marksBeforeFormatChange } from './format-change-marks.js';
import { blockBeforeFormatChange } from './suggested-formatting.js';
import { FOOTNOTE_MARKER } from './version-footnotes.js';

/** How the versions' suggestions count: as if every one were rejected, or accepted. */
export type CompareSuggestions = 'rejected' | 'accepted';

/** What a block reads as, from a position. */
export interface VersionBlockReading {
  readonly text: string;
  /** Each character of `text`'s position in the document. */
  readonly positions: number[];
  /** The text with each run the document generates as one placeholder. */
  readonly authored: string;
  /** The block's presentation and its runs of text by their marks, targets and review marks aside. */
  readonly format: string;
  /** The block's presentation alone, which `format` starts with. */
  readonly presentation: string;
  /** Its runs of text by their marks, which `format` ends with. */
  readonly runs: readonly FormatRun[];
  /** Its kind and the attributes that say what it holds, its inline objects' among them. */
  readonly content: string;
  /** The part of `content` its inline objects give, which a block joined to it adds. */
  readonly inlineContent: string;
  /** Where its links point, in order. */
  readonly links: string;
  /** What its references cite, in order. */
  readonly references: string;
  /** The values the document generates in it: generated text and attributes. */
  readonly generated: string;
  /** The footnote each object character (`￼`) of `text` marks, null for another object. */
  readonly objects: (string | null)[];
  /** What each object character (`￼`) of `text` holds: its object's attributes and content. */
  readonly objectValues: string[];
  /** The object of each object character (`￼`) of `text`. */
  readonly objectNodes: ProseMirrorNode[];
}

// The attributes that say where a block is or who wrote it, not how it looks.
const VOLATILE_ATTRS = new Set([
  'dataId',
  'dataAuthor',
  'dataAiSession',
  'splitPartIndex',
  'suggestionSplitKind',
  'suggestionSplitId',
  'suggestionFormat',
  'suggestionBreak',
  'orphanedListContinuation',
  'continuationPlaceholder',
]);

// The attributes the document generates: rendered output, layout ranges and status.
const GENERATED_ATTRS = new Set([
  'renderedAt',
  'provenance',
  'entryStart',
  'entryEnd',
  'codeBlockContinued',
  'codeLineContinued',
]);

// The marks that record a review rather than formatting.
const REVIEW_MARKS = new Set([
  'comment_highlight',
  'insertion',
  'deletion',
  'format_change',
  'contributor',
]);

// A reference's attributes that say how it shows or whether it resolved, not what it cites.
const REFERENCE_STATUS = new Set(['broken', 'referenceBaseline', 'libraryLabel']);

// The inline nodes whose text the document fills in.
const GENERATED_INLINE = new Set(['template_variable']);

// The containers whose content the document generates.
const GENERATED_CONTAINERS = new Set(['script_block', 'dynamic_template']);

const PLACEHOLDER = '�';

/** A node as a reading takes it: its kind's name and its attributes. */
interface ReadNode {
  readonly type: { readonly name: string };
  readonly attrs: Attrs;
}

function attrsOf(node: ReadNode, generated = false) {
  return Object.entries(node.attrs).filter(
    ([name]) => !VOLATILE_ATTRS.has(name) && GENERATED_ATTRS.has(name) === generated,
  );
}

// The attributes that say only how a block or a container looks, a change of which is formatting;
// every other attribute says what it holds or how it is built, a change of which is a modification.
const PRESENTATION_ATTRS = new Set([
  'className',
  'numbered',
  'objectLayout',
  'width',
  'height',
  'colwidth',
  'rowHeight',
  'textAlign',
  'verticalAlign',
  'textColor',
  'backgroundColor',
  'tableBorderClass',
  'imageStyle',
  'templateImageAlignment',
  'templateImageConstrain',
  'templateImageWidth',
  'templateImageHeight',
]);

const attrsFormat = (node: ReadNode) =>
  JSON.stringify(attrsOf(node).filter(([name]) => PRESENTATION_ATTRS.has(name)));

const attrsContent = (node: ReadNode) =>
  `${node.type.name}${JSON.stringify(attrsOf(node).filter(([name]) => !PRESENTATION_ATTRS.has(name)))}`;

// A run's formatting by its marks; a link or a reference counts by its kind, its target aside.
function marksFormat(marks: readonly Mark[]): string {
  return marks
    .flatMap((mark) => {
      if (REVIEW_MARKS.has(mark.type.name)) return [];
      return mark.type.name === 'link' || mark.type.name === 'reference'
        ? [mark.type.name]
        : [`${mark.type.name}${JSON.stringify(mark.attrs)}`];
    })
    .join(',');
}

function targetOf(marks: readonly Mark[], name: string): string | null {
  const mark = marks.find((each) => each.type.name === name);
  if (!mark) return null;
  if (name === 'link') return `${String(mark.attrs.href)} ${String(mark.attrs.target)}`;
  return JSON.stringify(Object.entries(mark.attrs).filter(([attr]) => !REFERENCE_STATUS.has(attr)));
}

// A node as a reading takes it: with every suggestion rejected, a block whose formatting a
// suggestion changed reads with its kind and attributes before the change.
const blockRead = (node: ProseMirrorNode, suggestions: CompareSuggestions): ReadNode =>
  (suggestions === 'rejected' && blockBeforeFormatChange(node)) || node;

// A run's marks as a reading takes them: with every suggestion rejected, those before its pending
// format change; with every suggestion accepted, its own.
const marksRead = (node: ProseMirrorNode, suggestions: CompareSuggestions): readonly Mark[] =>
  suggestions === 'rejected' ? marksBeforeFormatChange(node) : node.marks;

// Whether a suggestion leaves the text out: an insertion rejected, or a deletion accepted.
const isLeftOut = (node: ProseMirrorNode, suggestions: CompareSuggestions) =>
  node.marks.some(
    (mark) => mark.type.name === (suggestions === 'rejected' ? 'insertion' : 'deletion'),
  );

// Whether a run's text is generated: a reference's text, or a variable's value.
const isGeneratedRun = (node: ProseMirrorNode) =>
  GENERATED_INLINE.has(node.type.name) ||
  (node.isText && node.marks.some((mark) => mark.type.name === 'reference'));

// The targets of runs in order, each once for a run of text under one target.
function addTarget(targets: string[], target: string | null) {
  if (target !== null && targets.at(-1) !== target) targets.push(target);
}

/**
 * A text block's or leaf block's reading, from its position. In a container whose content the
 * document generates, all its text and formatting count as generated.
 */
/** A run of text by its marks, and its length. */
export interface FormatRun {
  readonly format: string;
  readonly length: number;
}

/** The targets of two blocks read as one, in order, each once for a run under one target. */
export function joinedTargets(first: string, second: string): string {
  const targets = first ? first.split('\n') : [];
  for (const target of second ? second.split('\n') : []) addTarget(targets, target);
  return targets.join('\n');
}

/** The format runs of two blocks read as one, as a paragraph break taken away joins them. */
export function joinedRuns(first: readonly FormatRun[], second: readonly FormatRun[]): FormatRun[] {
  const [head, ...rest] = second;
  const last = first.at(-1);
  if (!head || last?.format !== head.format) return [...first, ...second];
  return [
    ...first.slice(0, -1),
    { format: last.format, length: last.length + head.length },
    ...rest,
  ];
}

/** A block's format: its presentation and its runs. */
export const formatOf = (presentation: string, runs: readonly FormatRun[]) =>
  presentation + runs.map((run) => `|${String(run.length)}:${run.format}`).join('');

// The reading of a generated block, such as a list of contents: its text and format are one
// generated value, compared as a whole.
const generatedReading = (
  read: Pick<
    VersionBlockReading,
    'text' | 'positions' | 'objects' | 'objectValues' | 'objectNodes'
  >,
  format: string,
): VersionBlockReading => ({
  ...read,
  authored: '',
  format: '',
  presentation: '',
  runs: [],
  content: '',
  inlineContent: '',
  links: '',
  references: '',
  generated: read.text + format,
});

export function readVersionBlock(
  node: ProseMirrorNode,
  {
    pos,
    suggestions,
    generated,
  }: { pos: number; suggestions: CompareSuggestions; generated: boolean },
): VersionBlockReading {
  const positions: number[] = [];
  const runs: { format: string; length: number }[] = [];
  const links: string[] = [];
  const references: string[] = [];
  const block = blockRead(node, suggestions);
  const values: string[] = [JSON.stringify(attrsOf(block, true))];
  const content: string[] = [];
  const objects: (string | null)[] = [];
  const objectValues: string[] = [];
  const objectNodes: ProseMirrorNode[] = [];
  let text = '';
  let authored = '';
  node.forEach((child, offset) => {
    if (isLeftOut(child, suggestions)) return;
    const value = child.isText ? (child.text ?? '') : child.isLeaf ? '￼' : child.textContent;
    const marks = marksRead(child, suggestions);
    const inline = blockRead(child, suggestions);
    const format = marksFormat(marks) + (child.isText ? '' : attrsFormat(inline));
    const last = runs.at(-1);
    if (last?.format === format) last.length += value.length;
    else runs.push({ format, length: value.length });
    addTarget(links, targetOf(marks, 'link'));
    addTarget(references, targetOf(marks, 'reference'));
    if (!child.isText) {
      values.push(JSON.stringify(attrsOf(inline, true)));
      content.push(attrsContent(inline));
    }
    if (value === '￼') {
      objectValues.push(JSON.stringify(attrsOf(inline, true)) + attrsContent(inline));
      objectNodes.push(child);
      const note: unknown = child.attrs.footnoteId;
      objects.push(child.type.name === FOOTNOTE_MARKER && isString(note) ? note : null);
    }
    if (isGeneratedRun(child)) {
      values.push(value);
      if (!authored.endsWith(PLACEHOLDER)) authored += PLACEHOLDER;
    } else authored += value;
    for (let index = 0; index < value.length; index += 1) positions.push(pos + 1 + offset + index);
    text += value;
  });
  const presentation = attrsFormat(block);
  const format = formatOf(presentation, runs);
  if (generated)
    return generatedReading({ text, positions, objects, objectValues, objectNodes }, format);
  return {
    text,
    positions,
    authored,
    format,
    presentation,
    runs,
    content: attrsContent(block) + content.join(''),
    inlineContent: content.join(''),
    links: links.join('\n'),
    references: references.join('\n'),
    generated: values.join(''),
    objects,
    objectValues,
    objectNodes,
  };
}

/** The containers a block sits in, the document's sections and regions aside. */
interface VersionContainers {
  /** Outermost first, by their kind and what their attributes say they hold or how they are built. */
  readonly container: string;
  /** Outermost first, by their presentation. */
  readonly containerFormat: string;
  /** Whether one of them holds content the document generates. */
  readonly generated: boolean;
  /**
   * The element id of the innermost one that has one, or of the object it holds, such as a
   * table's for its caption; null for a block directly in a section.
   */
  readonly parent: string | null;
}

const idOf = (node: ProseMirrorNode) => (isString(node.attrs.dataId) ? node.attrs.dataId : null);

// A container's element id: its own, or, for a holder such as a table's or a code block's with its
// caption, the id of the first object it holds that has one, which for a code block is a text block.
function containerId(node: ProseMirrorNode): string | null {
  const holder = CAPTION_HOLDER_TYPES.has(node.type.name);
  let id = idOf(node);
  node.forEach((child) => {
    // A holder's object is the child it holds, never its caption.
    if (CAPTION_TYPES.has(child.type.name)) return;
    id ??= child.isTextblock && !holder ? null : idOf(child);
  });
  return id;
}

/** The containers read so far in one version, by where each container's content starts. */
export type ContainersRead = Map<number, VersionContainers>;

const NO_CONTAINERS: VersionContainers = {
  container: '',
  containerFormat: '',
  generated: false,
  parent: null,
};

// A container's reading after those around it.
const join = (before: string, next: string) => (before ? `${before}>${next}` : next);

// The containers down to a depth, read on those down to the depth above.
function containersTo(
  $pos: ResolvedPos,
  depth: number,
  { suggestions, read }: { suggestions: CompareSuggestions; read: ContainersRead },
): VersionContainers {
  if (depth === 0) return NO_CONTAINERS;
  const start = $pos.start(depth);
  const known = read.get(start);
  if (known) return known;
  const outer = containersTo($pos, depth - 1, { suggestions, read });
  const node = $pos.node(depth);
  let own = outer;
  if (!isStructureNode(node)) {
    const block = blockRead(node, suggestions);
    own = {
      container: join(outer.container, attrsContent(block)),
      containerFormat: join(outer.containerFormat, attrsFormat(block)),
      generated: outer.generated || GENERATED_CONTAINERS.has(node.type.name),
      parent: containerId(node) ?? outer.parent,
    };
  }
  read.set(start, own);
  return own;
}

/**
 * The containers a block sits in, from its position, read with the versions' suggestions. A
 * version's blocks read in one go share `read`, so blocks in one container read it once.
 */
export function containersOf(
  $pos: ResolvedPos,
  suggestions: CompareSuggestions,
  read: ContainersRead = new Map(),
): VersionContainers {
  return containersTo($pos, $pos.depth, { suggestions, read });
}
