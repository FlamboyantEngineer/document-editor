// The template settings the template editor offers, as data: where each sits in a template, what
// kind of value it takes, and the card or section of the editor it belongs to. And reading and
// writing a setting by its path, where an absent value inherits from the parent template.

import {
  PAGE_SIZE_DIMENSIONS,
  TEMPLATE_FORMAT_VERSION,
  type TemplateFile,
  type TemplateSection,
} from '../../model/index.js';
import { isFields, isJsonValue, isString, type JsonValue } from '../../utils/value-guards.js';
import type { Writable } from '../../utils/writable.js';

/** The kinds of value a setting takes. */
export type SettingKind =
  | { readonly type: 'text' }
  | { readonly type: 'length' }
  | {
      readonly type: 'number';
      readonly min?: number;
      readonly max?: number;
      readonly step?: number;
    }
  | { readonly type: 'color' }
  | { readonly type: 'boolean' }
  /** A size in points, such as a font's. */
  | { readonly type: 'points' }
  /** A font, from the editor's `fonts`, or its `codeFonts` for code, or typed. */
  | { readonly type: 'font'; readonly code?: boolean }
  /** A numbering format: a character for each level, such as `1.1` or `A.i`. */
  | { readonly type: 'numbering' }
  /** Four sides, in points, or for page margins in the page's own unit. */
  | {
      readonly type: 'sides';
      readonly unit: 'pt' | 'page';
      /** What one side is called, after its name, such as `margin` in `Top margin`. */
      readonly side: string;
    }
  /** Fields on one row, each a setting below the strip's path with a short `letter` before it. */
  | { readonly type: 'strip'; readonly cells: readonly TemplateSetting[] }
  | { readonly type: 'select'; readonly options: readonly { id: string; label: string }[] }
  /** A choice among a few, shown as segments. */
  | { readonly type: 'choice'; readonly options: readonly { id: string; label: string }[] };

/** A setting of a template. */
export interface TemplateSetting {
  /** Unique in its card or section. */
  readonly id: string;
  /** Where the setting sits in a template, below its card or section. */
  readonly path: readonly string[];
  readonly label: string;
  readonly kind: SettingKind;
  /** Words the settings filter also finds the setting by. */
  readonly keywords?: readonly string[];
  /** Its label in a template section's settings, where it differs, such as what it inherits. */
  readonly sectionLabel?: string;
  /** The heading of the run of rows it is in, such as `Paper`, and in a template section's. */
  readonly group?: { readonly document: string; readonly section: string };
  /** In a strip, the short label before the field, such as `Before`. */
  readonly letter?: string;
  /** A short caption under the field. */
  readonly hint?: string;
  /** What the field's hover text says while it has a value of its own, such as examples. */
  readonly tip?: string;
  /** Whether only the document's settings may set it, never a section's. */
  readonly documentOnly?: boolean;
  /** Whether it applies on pages only, so a template for the web layout has no row for it. */
  readonly pagesOnly?: boolean;
  /** Why a value is not valid, shown on the field; null while it is. */
  readonly check?: (value: JsonValue) => string | null;
}

/**
 * The rows of a style a card starts with: its font and size, or its size alone, its weight, slant
 * and underline, or its weight and slant alone (`emphasis`), its alignment (with justified or not),
 * color, spacing, line height, and numbering.
 */
export type StylePart =
  | 'font'
  | 'size'
  | 'face'
  | 'emphasis'
  | 'align'
  | 'justify'
  | 'color'
  | 'spacing'
  | 'lineHeight'
  | 'numbering';

/** A card of settings in a section: a style's rows, then its own settings. */
export interface TemplateSettingCard {
  /** Unique in its section. */
  readonly id: string;
  readonly title: string;
  /** Where the card's settings sit, below the section's scope. */
  readonly path: readonly string[];
  readonly style?: readonly StylePart[];
  /** Code takes its fonts from the editor's `codeFonts`. */
  readonly code?: boolean;
  /** Whether its rows sit in the section under its title, rather than in a card that opens. */
  readonly inline?: boolean;
  readonly settings?: readonly TemplateSetting[];
}

/** A section of the template editor: its settings and cards, below a scope of the template. */
export interface TemplateSettingSection {
  readonly id: string;
  readonly title: string;
  /** The path its settings' paths start from. */
  readonly scope: readonly string[];
  readonly settings: readonly TemplateSetting[];
  readonly cards?: readonly TemplateSettingCard[];
  /** Whether only the document's settings may set it, never a section's. */
  readonly documentOnly?: boolean;
  /** Whether it applies on pages only, so a template for the web layout has no section for it. */
  readonly pagesOnly?: boolean;
}

/** The text of the template editor's rows. */
export interface TemplateSettingsLabels {
  /** A custom style name another style has. */
  readonly styleNameTaken: string;
  /** A custom style name that is not a letter followed by letters, digits, `_` or `-`. */
  readonly styleNameInvalid: string;
  /** The names of four sides, before what a side is called, such as `Top` in `Top margin`. */
  readonly sides: Readonly<Record<'top' | 'right' | 'bottom' | 'left', string>>;
  /** Names numbering's switch. */
  readonly numbered: string;
  /** Captions a switch that is on. */
  readonly on: string;
  /** Captions a switch that is off. */
  readonly off: string;
  /** The field menu's entry that drops the field's own value for the inherited one. */
  readonly resetToInherited: string;
  /** Says what a field that inherits shows while hovered: where it comes from, and how to override it. */
  readonly inheritedTitle: (source: string) => string;
  /** Says a typed length is not one. */
  readonly lengthInvalid: string;
  /** Says a typed number, such as a margin's, is not a number that is zero or more. */
  readonly numberInvalid: string;
}

/** The English text of the template editor's rows. */
export const DEFAULT_TEMPLATE_SETTINGS_LABELS: TemplateSettingsLabels = {
  styleNameTaken: 'Another style has this name.',
  styleNameInvalid: 'Start with a letter; then up to 15 letters, digits or _.',
  sides: { top: 'Top', right: 'Right', bottom: 'Bottom', left: 'Left' },
  numbered: 'Numbered',
  on: 'On',
  off: 'Off',
  resetToInherited: 'Reset to inherited value',
  inheritedTitle: (source) => `Inherited from ${source}. Set a value to override it.`,
  lengthInvalid: 'Type a length such as 12pt or 6mm, or a number of pixels.',
  numberInvalid: 'Type a number that is zero or more, such as 0.125.',
};

/** A setting of a kind at a path, written with dots. */
export const setting = (path: string, label: string, kind: SettingKind): TemplateSetting => ({
  id: path,
  path: path.split('.'),
  label,
  kind,
});

/** A choice from a list. */
export const select = (...options: [string, string][]): SettingKind => ({
  type: 'select',
  options: options.map(([id, label]) => ({ id, label })),
});

/** A choice among a few, as segments. */
export const choice = (...options: [string, string][]): SettingKind => ({
  type: 'choice',
  options: options.map(([id, label]) => ({ id, label })),
});

/** What a numbering format's characters number with. */
export const NUMBERING_HINT =
  '1, a, A, i or I for each level, parted by . - ) _ or a space, such as 1.1, A.1 or I-a)';

/** How the text before a number reads, with examples. */
export const NUMBER_PREFIX_TIP =
  'Text before the number, such as “Chapter ” or “(”; left empty, it inherits';

/** How the text after a number reads, with examples. */
export const NUMBER_SUFFIX_TIP =
  'Text after the number, such as “)” or “ –”; left empty, it inherits';

/** A numbering format's setting. */
export const numberingSetting = (path: string, label: string): TemplateSetting => ({
  ...setting(path, label, { type: 'numbering' }),
  hint: NUMBERING_HINT,
  tip: NUMBERING_HINT,
});

/** The text before or after a number. */
export const affixSetting = (
  path: string,
  label: string,
  side: 'prefix' | 'suffix',
): TemplateSetting => ({
  ...setting(path, label, { type: 'text' }),
  tip: side === 'prefix' ? NUMBER_PREFIX_TIP : NUMBER_SUFFIX_TIP,
});

/** Fields on one row, each a setting below the strip's path. */
export const strip = (
  path: string,
  label: string,
  cells: readonly TemplateSetting[],
): TemplateSetting => {
  const templateSetting: Writable<TemplateSetting> = {
    ...setting(path, label, { type: 'strip', cells }),
  };
  if (!path) {
    templateSetting.id = label;
    templateSetting.path = [];
  }
  templateSetting.keywords = cells.map((cell) => cell.label);
  return templateSetting;
};

/** A strip's cell: a setting with the short label before its field. */
export const cell = (letter: string, each: TemplateSetting): TemplateSetting => ({
  ...each,
  letter,
});

/** The page sizes a template may name. */
export const PAGE_SIZES = Object.keys(PAGE_SIZE_DIMENSIONS);

/** The text styles, each a card, by their key in a template's styles, in reading order. */
export const TEXT_STYLES = [
  { id: 'title', label: 'Title' },
  ...[1, 2, 3, 4, 5, 6].map((level) => ({
    id: `heading${String(level)}`,
    label: `Heading ${String(level)}`,
  })),
  { id: 'paragraph', label: 'Paragraph' },
] as const;

/** The fonts a font field suggests unless the editor is given its own. */
export const DEFAULT_FONTS: readonly string[] = [
  'Arial',
  'Calibri',
  'Cambria',
  'Courier New',
  'Georgia',
  'Helvetica',
  'Segoe UI',
  'Times New Roman',
  'Verdana',
];

/** The monospace fonts a code font field suggests unless the editor is given its own. */
export const DEFAULT_CODE_FONTS: readonly string[] = [
  'Cascadia Code',
  'Consolas',
  'Courier New',
  'Fira Code',
  'JetBrains Mono',
  'Menlo',
  'Monaco',
  'Source Code Pro',
];

/** Whether a template's JSON value is a list. */
export const isJsonList = (value: JsonValue | undefined): value is readonly JsonValue[] =>
  Array.isArray(value);

/** A template's JSON object, such as a style's settings. */
export type JsonFields = { readonly [field: string]: JsonValue };

/** Whether a template's JSON value is an object, not a list. */
export const isJsonFields = (value: JsonValue | undefined): value is JsonFields => isFields(value);

// The value at one key of a JSON value: a field of an object, or a numbered entry of a list.
function childAt(value: JsonValue | undefined, key: string): JsonValue | undefined {
  if (isJsonList(value)) return /^\d+$/.test(key) ? value[Number(key)] : undefined;
  return isFields(value) ? value[key] : undefined;
}

/** A template's value, such as a template, a section or stored content, as the JSON it is stored as. */
export function jsonOf<V>(value: V): V & JsonValue {
  if (!isJsonValue(value)) throw new TypeError('A template holds a value JSON cannot store.');
  return value;
}

/** The value at a path of a template, or of one of its sections, or undefined. */
export function settingAt(
  template: TemplateFile | TemplateSection,
  path: readonly string[],
): JsonValue | undefined {
  let value: JsonValue | undefined = jsonOf(template);
  for (const key of path) value = childAt(value, key);
  return value;
}

// Whether a value leaves its setting to the parent: nothing, or an object that sets nothing.
const isGone = (value: JsonValue | undefined) =>
  value === null || value === undefined || (isFields(value) && Object.keys(value).length === 0);

// A list with an entry set at an index, or set to null, so it inherits the parent's entry at that
// index (lists merge by index); nulls at the end go, and a list of nulls goes too.
function withEntry(
  target: JsonValue | undefined,
  index: number,
  child: JsonValue | undefined,
): JsonValue[] | undefined {
  const list: JsonValue[] = isJsonList(target) ? [...target] : [];
  while (list.length <= index) list.push(null);
  list[index] = isGone(child) || child === undefined ? null : child;
  while (list.length && list.at(-1) === null) list.pop();
  return list.length ? list : undefined;
}

// An object with a value set at a path, or taken out when it is null; objects left empty go too.
// A number key sets an entry of a list.
function withValue(
  target: JsonValue | undefined,
  path: readonly string[],
  value: JsonValue | undefined,
): JsonValue | undefined {
  const [key, ...rest] = path;
  if (key === undefined) return target;
  const child = rest.length === 0 ? value : withValue(childAt(target, key), rest, value);
  if (/^\d+$/.test(key)) return withEntry(target, Number(key), child);
  const next: Writable<JsonFields> = isFields(target) ? { ...target } : {};
  if (isGone(child) || child === undefined) delete next[key];
  else next[key] = child;
  return next;
}

// Whether an edited value is still a template: its format version and id.
const isTemplateFile = <V>(value: V): value is V & TemplateFile =>
  isFields(value) && value.formatVersion === TEMPLATE_FORMAT_VERSION && isString(value.id);

// Whether an edited value is still a template's section: its name.
const isTemplateSection = <V>(value: V): value is V & TemplateSection =>
  isFields(value) && isString(value.name);

/**
 * A template with a setting changed: null or undefined inherits it from the parent again, and an
 * empty string is the template's own empty value. A number in the path is an index in a list,
 * whose other entries stay as they are, or null to inherit the parent's.
 */
export function withSetting(
  template: TemplateFile,
  path: readonly string[],
  value: JsonValue | undefined,
): TemplateFile {
  return editedTemplate(withValue(jsonOf(template), path, value));
}

/** An edited template's JSON as a template again; throws when the edit took its identity. */
export function editedTemplate(edited: JsonValue | undefined): TemplateFile {
  if (!isTemplateFile(edited)) throw new RangeError('An edited template needs its version and id.');
  return edited;
}

/** A template's section with a setting changed, as `withSetting` changes a template's. */
export function withSectionSetting(
  section: TemplateSection,
  path: readonly string[],
  value: JsonValue | undefined,
): TemplateSection {
  const edited = withValue(jsonOf(section), path, value);
  if (!isTemplateSection(edited)) throw new RangeError(`A section needs its ${path.join('.')}.`);
  return edited;
}
