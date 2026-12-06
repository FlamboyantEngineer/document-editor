// The levels of Word's numbering definitions, built from a template's numbering formats: headings
// one level each with the numbers of the levels above, paragraph levels likewise, and lists with
// their bullet or number. Word writes a level's number as `%n` in the level's text.

import {
  resolveParagraphNumberingConfig,
  shouldInsertPrefixSeparator,
} from '../../numbering/document-numbering.js';
import {
  type NumberingStyleConfig,
  resolveCounterStyleToken,
} from '../../numbering/numbering-format.js';
import {
  hasParagraphNumbers,
  resolveParagraphLevelStyle,
} from '../../numbering/paragraph-numbering.js';
import { resolveHeadingNumbering } from '../../templates/template-numbering.js';
import type { ListSettings, TemplateStyles } from '../template-format.js';
import { escapeXml, toTwips } from './word-xml.js';

/** One numbering level: Word's number format, its text and indentation. */
export interface WordLevel {
  readonly format: string;
  readonly text: string;
  /** Where the text starts and how far the number hangs before it, in twips. */
  readonly indent?: { readonly left: number; readonly hanging: number } | undefined;
}

const WORD_FORMATS = new Map<string, string>([
  ['decimal', 'decimal'],
  ['lower-alpha', 'lowerLetter'],
  ['upper-alpha', 'upperLetter'],
  ['lower-roman', 'lowerRoman'],
  ['upper-roman', 'upperRoman'],
]);

const NONE: WordLevel = { format: 'none', text: '' };

function wordFormat(token: string | undefined): string {
  return WORD_FORMATS.get(resolveCounterStyleToken(token ?? '1')) ?? 'decimal';
}

/** What a level prints besides its level numbers. */
interface LevelText {
  readonly prefix?: string | undefined;
  readonly suffix?: string | undefined;
  /** The Word level its first number is, from 1. */
  readonly first?: number | undefined;
  /** The heading number the level's numbers follow, as literal text (`ParagraphContext`). */
  readonly context?: ParagraphContext | undefined;
}

// The heading number a level's numbers follow, and the format's separator after it when the
// heading's own format has none. Word reads `%` in a level's text as a level number, so the literal
// text leaves it out.
function contextText(config: NumberingStyleConfig, context: ParagraphContext | undefined): string {
  const text = context?.text.replaceAll('%', '') ?? '';
  if (!text || context?.separated || !config.hasTrailingSeparator) return text;
  return text + config.trailingSeparator;
}

/**
 * A level that prints `depth` level numbers, from level `first`, as the template's format writes
 * them, after the heading number it follows and with its prefix and suffix; nothing when the format
 * numbers fewer levels.
 */
function numberedLevel(
  config: NumberingStyleConfig,
  depth: number,
  { prefix = '', suffix = '', first = 1, context }: LevelText = {},
): WordLevel {
  if (config.levels.length < depth || depth < 1) return NONE;
  const shown = config.levels.slice(0, depth);
  let text = contextText(config, context);
  text += shown
    .map((level, index) => `%${String(first + index)}${index < depth - 1 ? level.separator : ''}`)
    .join('');
  if (config.hasTrailingSeparator) text += config.trailingSeparator;
  const lead = shouldInsertPrefixSeparator(prefix, config.trailingSeparator)
    ? prefix + config.trailingSeparator
    : prefix;
  text = lead + text + suffix;
  return { format: wordFormat(shown[depth - 1]?.token), text };
}

/** Each heading level's numbering, levels 1 to 6. */
export function headingLevels(styles: TemplateStyles): WordLevel[] {
  return resolveHeadingNumbering(styles).map((numbering, index) =>
    numberedLevel(numbering.config, index + 1, numbering),
  );
}

/** The heading the paragraphs follow: its level, and its number with its own separator or not. */
export interface ParagraphContext {
  readonly depth: number;
  readonly text: string;
  readonly separated: boolean;
}

/**
 * Each paragraph level's numbering, levels 1 to 6, indented where the level says: at the level of
 * its displayed depth under the heading it follows, after that heading's number, as the editor
 * numbers it.
 */
export function paragraphLevels(
  styles: TemplateStyles,
  context: ParagraphContext = { depth: 0, text: '', separated: false },
): WordLevel[] {
  const config = resolveParagraphNumberingConfig(styles.paragraph);
  // A scope whose paragraph format is switched off numbers no level, whatever a level's own says.
  if (!hasParagraphNumbers(config)) return [1, 2, 3, 4, 5, 6].map(() => NONE);
  return [1, 2, 3, 4, 5, 6].map((level) => {
    const style = resolveParagraphLevelStyle(config, level, context.depth);
    const format = style.styleConfig;
    // A format with fewer levels than the paragraph's prints the paragraph's own last levels.
    const depth = Math.min(level, format?.levels.length ?? 0);
    const numbered =
      format && depth
        ? numberedLevel(format, depth, { ...config, first: level - depth + 1, context })
        : NONE;
    const left = toTwips(style.textIndent);
    const start = toTwips(style.numberIndent) ?? 0;
    const indent = left === null ? undefined : { left, hanging: Math.max(0, left - start) };
    return { ...numbered, indent };
  });
}

const BULLETS = new Map<string, string>([
  ['disc', '•'],
  ['circle', '◦'],
  ['square', '▪'],
]);

const NESTED_LEVELS = 9;

/** Where a list level's text starts and how far its marker hangs before it, in twips. */
export function listIndent(list: ListSettings | null | undefined, depth: number) {
  const step = toTwips(list?.indentation) ?? 360;
  return { left: step * (depth + 1), hanging: Math.min(step, 360) };
}

/** A bulleted list's nine levels, each with the template's bullet. */
export function bulletLevels(list: ListSettings | null | undefined): WordLevel[] {
  const bullet = list?.bullet ?? 'disc';
  const text = bullet === 'none' ? '' : (BULLETS.get(bullet) ?? bullet);
  return Array.from({ length: NESTED_LEVELS }, (_, depth) => ({
    format: text ? 'bullet' : 'none',
    text,
    indent: listIndent(list, depth),
  }));
}

/** A numbered list's nine levels, each with the template's format, prefix and suffix. */
export function numberLevels(list: ListSettings | null | undefined): WordLevel[] {
  const format = list?.format?.trim() || '1.';
  const token = /[A-Za-z0-9]/.exec(format)?.[0] ?? '1';
  const separator = format.slice(format.indexOf(token) + 1);
  return Array.from({ length: NESTED_LEVELS }, (_, depth) => ({
    format: wordFormat(token),
    text: (list?.prefix ?? '') + `%${String(depth + 1)}` + (separator + (list?.suffix ?? '')),
    indent: listIndent(list, depth),
  }));
}

/** A level as Word writes it in an abstract numbering definition, its elements in the schema's order. */
export function writeLevel(level: WordLevel, index: number): string {
  const indent = level.indent
    ? `<w:pPr><w:ind w:left="${String(level.indent.left)}" w:hanging="${String(level.indent.hanging)}"/></w:pPr>`
    : '';
  const suffix = !level.text ? 'nothing' : level.indent ? null : 'space';
  return [
    `<w:lvl w:ilvl="${String(index)}">`,
    '<w:start w:val="1"/>',
    `<w:numFmt w:val="${level.format}"/>`,
    // A number without a hanging indent is followed by a space, as the editor shows it; a level
    // that shows nothing by nothing.
    suffix ? `<w:suff w:val="${suffix}"/>` : '',
    `<w:lvlText w:val="${escapeXml(level.text)}"/>`,
    '<w:lvlJc w:val="left"/>',
    indent,
    '</w:lvl>',
  ].join('');
}
