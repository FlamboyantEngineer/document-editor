// The bounds a scope's text settings keep so its pages stay readable: a font size of at least 1pt
// whose line fits the room the page leaves for text, a line height from 0.5 to 5, an indentation
// that leaves ten characters of text across, and any other length, such as a space before, smaller
// than that room. Lengths in `em` are read of the scope's paragraph size; the bounds are generous,
// so only a value that leaves a page unreadable breaks one.

import { type Fields, isFields, isNumber, isString } from '../../utils/value-guards.js';
import { lengthToCssPx } from '../templates/template-css-values.js';
import { type SettingShape, TEMPLATE_FIELDS } from './template-format-shape.js';

/** The room a scope's pages leave for text, in pixels; null across or down for a size unknown. */
export interface TextRoom {
  /** The height between the margins, header and footer. */
  readonly height: number | null;
  /** The width between the left and right margins. */
  readonly width: number | null;
  /** The size of the scope's paragraph text. */
  readonly text: number;
}

/** A bound a setting breaks: its path in the scope, and why. */
export interface BoundProblem {
  readonly path: string;
  readonly message: string;
  /** What it was found from, so a section that takes the same need not report it again. */
  readonly basis: string;
}

/** The size `rem` lengths and a paragraph's relative size are read of, as the stylesheet does. */
export const ROOT_TEXT_SIZE = 16;

// The least width of text across, in characters of the paragraph size, each half its size.
const LEAST_CHARACTERS = 10;

/** The least font size, 1pt, in pixels. */
export const LEAST_TEXT_SIZE = 4 / 3;
const LINE_HEIGHT_MIN = 0.5;
const LINE_HEIGHT_MAX = 5;
// A figure's default width is scaled to the text's width, so it has no bound.
const UNBOUNDED: ReadonlySet<string> = new Set(['defaultWidth']);
// The lengths that indent text across, which must leave the least width of text beside them.
const INDENTS: ReadonlySet<string> = new Set([
  'indentation',
  'numberIndent',
  'textIndent',
  'quoteIndent',
]);

type LooseRecord = Fields;

const isRecord = <V>(value: V): value is V & LooseRecord => isFields(value);

/** The least width of text across for a paragraph size. */
export const leastTextWidth = (text: number) => (LEAST_CHARACTERS * text) / 2;

// A length or font size in pixels, a relative one of `around`; null when it is not one.
export function pixelsOf<V>(value: V, around: number): number | null {
  if (!isString(value)) return null;
  const absolute = lengthToCssPx(value);
  if (absolute !== null) return Number.parseFloat(absolute);
  const match = /^(\d+(?:\.\d+)?)(em|rem|%)$/.exec(value);
  if (!match) return null;
  const number = Number(match[1]);
  if (match[2] === '%') return (around * number) / 100;
  return number * (match[2] === 'rem' ? ROOT_TEXT_SIZE : around);
}

interface Leaf {
  readonly path: string;
  readonly key: string;
  readonly kind: string;
  readonly value: unknown;
  /** The settings the leaf sits among, such as a style's line height beside its size. */
  readonly siblings: LooseRecord;
}

// A record of settings or a list of them: what holds settings.
type Holder = LooseRecord | readonly unknown[];

const isHolder = (value: unknown): value is Holder => isRecord(value) || Array.isArray(value);

// Each setting a value holds of a kind its shape names, with its path.
function leavesOf(shape: SettingShape, value: Holder, path: string): Leaf[] {
  if (isString(shape) || 'oneOf' in shape) return [];
  if ('list' in shape) {
    return isRecord(value)
      ? []
      : value.flatMap((entry, index) =>
          isHolder(entry) ? leavesOf(shape.list, entry, `${path}[${String(index)}]`) : [],
        );
  }
  if (!isRecord(value)) return [];
  const innerOf = (key: string) =>
    'object' in shape
      ? Object.hasOwn(shape.object, key)
        ? shape.object[key]
        : undefined
      : shape.record;
  return Object.entries(value).flatMap(([key, entry]) => {
    const inner = innerOf(key);
    if (inner === undefined || entry === null || entry === undefined) return [];
    const at = `${path}.${key}`;
    if (isString(inner)) return [{ path: at, key, kind: inner, value: entry, siblings: value }];
    return isHolder(entry) ? leavesOf(inner, entry, at) : [];
  });
}

/** A line height within its bounds: one outside them is read as the nearest bound, none as 1. */
export const readableLineHeight = <V>(value: V): number =>
  isNumber(value) && Number.isFinite(value)
    ? Math.min(Math.max(value, LINE_HEIGHT_MIN), LINE_HEIGHT_MAX)
    : 1;

// The bound a font size breaks, of the scope's paragraph size; a paragraph's own of the root's.
function sizeProblem(leaf: Leaf, room: TextRoom): string | null {
  const around = leaf.path === 'styles.paragraph.size' ? ROOT_TEXT_SIZE : room.text;
  const size = pixelsOf(leaf.value, around);
  if (size === null) return null;
  if (size < LEAST_TEXT_SIZE) return 'is too small to read: a font size must be at least 1pt';
  const line = size * readableLineHeight(leaf.siblings.lineHeight);
  return room.height !== null && line > room.height
    ? 'is too large: a line of it does not fit between the margins, header and footer'
    : null;
}

// The bound a length breaks: an indentation leaves the least width of text across, and any other
// length stays within the room the page leaves for text.
function lengthProblem(leaf: Leaf, room: TextRoom): string | null {
  const length = pixelsOf(leaf.value, room.text);
  if (length === null || UNBOUNDED.has(leaf.key)) return null;
  if (INDENTS.has(leaf.key)) {
    return room.width !== null && length > room.width - leastTextWidth(room.text)
      ? 'leaves no room for ten characters of text between the margins'
      : null;
  }
  const sides = [room.height, room.width].filter((side): side is number => side !== null);
  return sides.some((side) => length >= side)
    ? 'is larger than the room the page leaves for text'
    : null;
}

function leafProblem(leaf: Leaf, room: TextRoom): string | null {
  if (leaf.kind === 'size') return sizeProblem(leaf, room);
  if (leaf.kind === 'length') return lengthProblem(leaf, room);
  if (leaf.kind === 'lineHeight' && isNumber(leaf.value)) {
    return leaf.value < LINE_HEIGHT_MIN || leaf.value > LINE_HEIGHT_MAX
      ? `must be from ${String(LINE_HEIGHT_MIN)} to ${String(LINE_HEIGHT_MAX)} times the font size`
      : null;
  }
  return null;
}

const SCOPE_SHAPE = TEMPLATE_FIELDS;

/**
 * The bounds a scope's resolved styles and footnote settings break on pages that leave `room` for
 * text, each by its path in the scope, such as `styles.heading1.size`.
 */
export function textBoundProblems(
  scope: { styles?: unknown; footnotes?: unknown },
  room: TextRoom,
): BoundProblem[] {
  const leaves = [
    ...(SCOPE_SHAPE.styles && isHolder(scope.styles)
      ? leavesOf(SCOPE_SHAPE.styles, scope.styles, 'styles')
      : []),
    ...(SCOPE_SHAPE.footnotes && isHolder(scope.footnotes)
      ? leavesOf(SCOPE_SHAPE.footnotes, scope.footnotes, 'footnotes')
      : []),
  ];
  return leaves.flatMap((leaf) => {
    const message = leafProblem(leaf, room);
    return message
      ? [{ path: leaf.path, message, basis: JSON.stringify([leaf.value, leaf.siblings, room]) }]
      : [];
  });
}
