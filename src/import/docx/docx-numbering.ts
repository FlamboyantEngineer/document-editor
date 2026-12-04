// What a paragraph's numbering means in a stored document: a list item (bulleted or numbered, at a
// depth, from a start number), a numbered paragraph level, or a heading's numbering, which the
// template gives and the reader ignores. The writer names its abstract numberings `Headings`,
// `Paragraphs`, `Bullets` and `Numbers`; any other numbering is a list.

import type { Writable } from '../../utils/writable.js';
import { childElement, childElements, childValue, type XmlElement } from '../xml-read.js';

/** What a paragraph's numbering makes it. */
export type NumberingRole =
  | {
      readonly kind: 'list';
      readonly ordered: boolean;
      readonly depth: number;
      readonly start: number;
      readonly list: string;
    }
  | { readonly kind: 'paragraph'; readonly level: number }
  | { readonly kind: 'heading' };

interface Level {
  readonly format: string;
  readonly start: number;
  /** The paragraph style the level belongs to, whose paragraphs it numbers. */
  readonly style?: string;
}

interface Abstract {
  readonly name: string;
  readonly levels: ReadonlyMap<number, Level>;
}

interface Instance {
  readonly abstract: string;
  readonly overrides: ReadonlyMap<number, Partial<Level>>;
}

/** Where a paragraph's numbering comes from: its own properties and its paragraph style. */
interface NumberingSource {
  /** The paragraph's own `w:numPr`. */
  readonly own: XmlElement | null;
  /** Its style's (or a style it is based on) `w:numPr`. */
  readonly style: XmlElement | null;
  readonly styleId: string | null;
  /** The style's name, such as `List Bullet 2`. */
  readonly styleName: string | null;
}

/** A document's numbering definitions. */
export interface DocxNumbering {
  /** The role of a paragraph's numbering; null when it is numbered by nothing. */
  readonly roleOf: (source: NumberingSource) => NumberingRole | null;
}

// Word's built-in list styles below the first level, such as `List Bullet 2`, each a list of its
// own one level deeper.
const BUILT_IN_DEPTH = /^list (?:bullet|number) ([2-9])$/i;

// The numbering instance a paragraph takes: its own, else its style's.
const numIdOf = ({ own, style }: NumberingSource) =>
  childValue(own, 'w:numId') ?? childValue(style, 'w:numId');

// A paragraph's level: its own, else its style's, else the level its numbering gives its style;
// a built-in list style deeper than the first level whose numbering has one level sits that much
// deeper.
function depthOf(source: NumberingSource, abstract: Abstract | undefined): number {
  const stated = childValue(source.own, 'w:ilvl') ?? childValue(source.style, 'w:ilvl');
  const styled = [...(abstract?.levels ?? [])].find(([, level]) => level.style === source.styleId);
  const level = Number(stated ?? styled?.[0] ?? 0);
  const builtIn = BUILT_IN_DEPTH.exec(source.styleName ?? '');
  const depth = level === 0 && builtIn ? Number(builtIn[1]) - 1 : level;
  return Number.isInteger(depth) ? Math.min(8, Math.max(0, depth)) : 0;
}

// A list's start number: a whole number, or null for a missing or unreadable one.
function startOf(value: string | null): number | null {
  const start = Number(value ?? Number.NaN);
  return Number.isSafeInteger(start) && start >= 0 ? start : null;
}

// A numbering level's format, first number and the paragraph style it numbers.
function levelOf(level: XmlElement): Level {
  const read: Writable<Level> = {
    format: childValue(level, 'w:numFmt') ?? 'decimal',
    start: startOf(childValue(level, 'w:start')) ?? 1,
  };
  const style = childValue(level, 'w:pStyle');
  if (style) read.style = style;
  return read;
}

const levelsOf = (element: XmlElement) =>
  new Map(
    childElements(element, 'w:lvl').map((level): [number, Level] => [
      Number(level.attrs['w:ilvl'] ?? 0),
      levelOf(level),
    ]),
  );

/** A document's numbering, from its numbering part (none when it has none). */
export function readNumbering(root: XmlElement | null): DocxNumbering {
  const abstracts = new Map<string, Abstract>(
    childElements(root, 'w:abstractNum').map((element): [string, Abstract] => [
      element.attrs['w:abstractNumId'] ?? '',
      { name: childValue(element, 'w:name') ?? '', levels: levelsOf(element) },
    ]),
  );
  const instances = new Map<string, Instance>(
    childElements(root, 'w:num').map((element): [string, Instance] => [
      element.attrs['w:numId'] ?? '',
      {
        abstract: childValue(element, 'w:abstractNumId') ?? '',
        overrides: new Map(
          childElements(element, 'w:lvlOverride').map((override): [number, Partial<Level>] => {
            const level = childElement(override, 'w:lvl');
            const format = childValue(level, 'w:numFmt');
            const start =
              startOf(childValue(override, 'w:startOverride')) ??
              startOf(childValue(level, 'w:start'));
            const overridden: Writable<Partial<Level>> = {};
            if (format) overridden.format = format;
            if (start !== null) overridden.start = start;
            return [Number(override.attrs['w:ilvl'] ?? 0), overridden];
          }),
        ),
      },
    ]),
  );
  return {
    roleOf: (source) => {
      const id = numIdOf(source);
      const instance = id ? instances.get(id) : undefined;
      // numId 0 removes numbering a style gives.
      if (!id || id === '0' || !instance) return null;
      const abstract = abstracts.get(instance.abstract);
      const depth = depthOf(source, abstract);
      if (abstract?.name === 'Headings') return { kind: 'heading' };
      if (abstract?.name === 'Paragraphs')
        return { kind: 'paragraph', level: Math.min(6, depth + 1) };
      const level = { ...abstract?.levels.get(depth), ...instance.overrides.get(depth) };
      const ordered = level.format !== undefined && !['bullet', 'none'].includes(level.format);
      const start = level.start ?? 1;
      // The writer's bullets are one list whatever their instance: a checklist item's shows no
      // bullet, beside the plain items of its list.
      const list = abstract?.name === 'Bullets' ? `Bullets ${instance.abstract}` : id;
      return { kind: 'list', ordered, depth, start, list };
    },
  };
}

/** A paragraph's own numbering properties, or null. */
export const numberingOf = (pPr: XmlElement | null) => childElement(pPr, 'w:numPr');
