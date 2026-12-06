// Every section of the template editor as data, in the order it shows them below the text styles:
// page setup, language, paragraph numbering, header and footer, lists, the numbered objects, footnotes,
// contents, references and change bars.

import { canonicalLanguage } from '../../model/document-values.js';
import {
  findReferenceFormatError,
  listReferenceFormatKeys,
  PAGE_SIZE_DIMENSIONS,
} from '../../model/index.js';
import { EXTERNAL_DOCUMENT_REFERENCE_TYPE } from '../../model/reference-format.js';
import { isString, type JsonValue } from '../../utils/value-guards.js';
import { contentsSettings } from './contents-catalog.js';
import { OBJECT_SECTIONS } from './object-settings.js';
import {
  affixSetting,
  cell,
  choice,
  numberingSetting,
  PAGE_SIZES,
  select,
  setting,
  strip,
  type TemplateSetting,
  type TemplateSettingCard,
  type TemplateSettingSection,
} from './template-settings.js';

const text = { type: 'text' } as const;
const length = { type: 'length' } as const;
const color = { type: 'color' } as const;
const boolean = { type: 'boolean' } as const;
const LEVELS = [0, 1, 2, 3, 4, 5];
const levelName = (index: number) => `Level ${String(index + 1)}`;

// A page size with its dimensions, such as `A4 (210 × 297 mm)`.
function pageSizeLabel(size: string): string {
  const found = PAGE_SIZE_DIMENSIONS[size];
  if (!found) return size;
  const unit = found.width.replaceAll(/[\d.]/g, '');
  const across = found.width.replace(unit, '');
  const down = found.height.replace(unit, '');
  return `${size} (${across} × ${down} ${unit})`;
}

/** The bullets a bulleted list may show. */
const BULLETS: [string, string][] = [
  ['disc', '• Disc'],
  ['circle', '◦ Circle'],
  ['square', '▪ Square'],
  ['–', '– Dash'],
  ['none', 'None'],
];

// A region's settings: its height, its space to the content, and whether it takes its parent's.
const region = (key: 'header' | 'footer', label: string, space: string): TemplateSetting[] => [
  {
    ...setting(`${key}.inherit`, `Use the parent's ${key}`, boolean),
    sectionLabel: `Use the document's ${key}`,
  },
  setting(`${key}.height`, `${label} height`, length),
  setting(`${key}.spacingToContent`, space, length),
];

// The cards of the paragraph numbering's six levels.
const PARAGRAPH_LEVELS: TemplateSettingCard[] = LEVELS.map((index) => ({
  id: `level-${String(index)}`,
  title: levelName(index),
  path: ['levels', String(index)],
  settings: [
    numberingSetting('format', 'Format'),
    setting('numberIndent', 'Number indent', length),
    setting('textIndent', 'Text indent', length),
  ],
}));

// What a reference's target is called, by its kind.
const TARGETS = new Map<string, string>([
  ['heading', 'headings'],
  ['figure', 'figures'],
  ['table', 'tables'],
  ['codeblock', 'code blocks'],
  ['equation', 'equations'],
]);

/** A host's reference type besides other documents, with what its targets are in. */
export interface TemplateReferenceType {
  /** The type references record, as the schema knows it (`referenceTypes`). */
  readonly type: string;
  /** What its targets are in, after `in`, such as `the catalog`. */
  readonly label: string;
}

const OTHER_DOCUMENTS: TemplateReferenceType = {
  type: EXTERNAL_DOCUMENT_REFERENCE_TYPE,
  label: 'other documents',
};

// What a reference format key reads as: its target, and where it is.
function referenceTitle(key: string, types: readonly TemplateReferenceType[]): string {
  const [, internal] = /^internal-(.+)$/.exec(key) ?? [];
  if (internal) return `To ${TARGETS.get(internal) ?? internal}`;
  const { type, label } =
    [...types]
      .sort((one, other) => other.type.length - one.type.length)
      .find((entry) => key === entry.type || key.startsWith(`${entry.type}-`)) ?? OTHER_DOCUMENTS;
  const kind = key.slice(type.length + 1);
  return kind ? `To ${TARGETS.get(kind) ?? kind} in ${label}` : `To ${label}`;
}

// What a reference format may use, said under the first format.
const REFERENCE_TOKENS =
  'Uses {{ref.numbering}}, {{ref.title}}, {{ref.revision}}, {{doc.numbering}} and {{doc.title}}; left empty, it inherits';

/**
 * The references section for the host's reference types besides other documents (DOCUMENT-FORMAT
 * reference types): the format of each kind of reference, then whether each links to its target.
 */
export function referenceSection(
  types: readonly TemplateReferenceType[] = [],
): TemplateSettingSection {
  const all = [OTHER_DOCUMENTS, ...types];
  const keys = listReferenceFormatKeys(types.map(({ type }) => type));
  return {
    id: 'references',
    title: 'References',
    scope: ['references'],
    documentOnly: true,
    pagesOnly: true,
    settings: [],
    cards: [
      {
        id: 'formats',
        title: 'Format',
        path: ['formats'],
        settings: keys.map((key, index) => {
          const format = {
            ...setting(key, referenceTitle(key, all), text),
            check: (value: JsonValue) => (isString(value) ? findReferenceFormatError(value) : null),
          };
          return index === 0 ? { ...format, hint: REFERENCE_TOKENS } : format;
        }),
      },
      {
        id: 'links',
        title: 'Links to the target',
        path: ['links'],
        settings: keys.map((key) => setting(key, referenceTitle(key, all), boolean)),
      },
    ],
  };
}

const CHANGE_KINDS = ['insertions', 'deletions', 'modifications', 'formatting'] as const;

// Size and orientation, under the paper's heading, or the page's in a template section.
const PAPER = { document: 'Paper', section: 'Page' };

// The text before a number, its format and the text after, as one row, labelled above.
const numberStrip = (label: string): TemplateSetting =>
  strip('', label, [
    cell('Before', affixSetting('prefix', 'Before the number', 'prefix')),
    cell('Format', numberingSetting('format', label)),
    cell('After', affixSetting('suffix', 'After the number', 'suffix')),
  ]);

/** The editor's sections, in order, below the text styles. */
export const TEMPLATE_SECTIONS: readonly TemplateSettingSection[] = [
  {
    id: 'page',
    title: 'Page setup',
    scope: ['page'],
    settings: [
      {
        ...setting(
          'size',
          'Page size',
          select(...PAGE_SIZES.map((size): [string, string] => [size, pageSizeLabel(size)])),
        ),
        pagesOnly: true,
        group: PAPER,
      },
      {
        ...setting(
          'orientation',
          'Orientation',
          choice(['portrait', 'Portrait'], ['landscape', 'Landscape']),
        ),
        pagesOnly: true,
        group: PAPER,
      },
      setting('margins', 'Margins', { type: 'sides', unit: 'page', side: 'margin' }),
    ],
  },
  {
    // The language text is broken into lines in, when the document names none (DOCE-PAGINATION-9.16),
    // and the direction it runs in.
    id: 'language',
    title: 'Language and direction',
    scope: [],
    documentOnly: true,
    settings: [
      {
        ...setting('language', 'Language', text),
        hint: 'A language tag, such as en, en-GB or fr; documents in another language name their own',
        check: (value: JsonValue) =>
          value === '' || value === null || (isString(value) && canonicalLanguage(value))
            ? null
            : 'Type a language tag, such as en-GB.',
      },
      // The one direction the document's text runs in, when the document sets none
      // (DOCE-PAGINATION-9.12).
      {
        ...setting(
          'direction',
          'Text direction',
          choice(['ltr', 'Left to right'], ['rtl', 'Right to left']),
        ),
        hint: 'Text in the other direction runs that way only within its line',
      },
    ],
  },
  {
    id: 'paragraph-numbering',
    title: 'Paragraph numbering',
    pagesOnly: true,
    scope: ['styles', 'paragraph', 'numbering'],
    settings: [setting('enabled', 'Number paragraphs', boolean), numberStrip('Format')],
    cards: PARAGRAPH_LEVELS,
  },
  {
    id: 'regions',
    title: 'Header & footer',
    scope: [],
    pagesOnly: true,
    settings: [
      ...region('header', 'Header', 'Space below the header'),
      ...region('footer', 'Footer', 'Space above the footer'),
    ],
  },
  referenceSection(),
  {
    id: 'lists',
    title: 'Lists',
    scope: ['styles', 'list'],
    settings: [
      numberStrip('Numbering format'),
      setting('bullet', 'Bullet', select(...BULLETS)),
      setting('indentation', 'Indentation', length),
      strip('', 'Spacing', [
        cell('Before', setting('spaceBefore', 'Space before', length)),
        cell('After', setting('spaceAfter', 'Space after', length)),
      ]),
    ],
  },
  ...OBJECT_SECTIONS,
  {
    id: 'blocks',
    title: 'Block spacing',
    scope: ['styles', 'blocks'],
    settings: [
      strip('', 'Quotes', [
        cell('Indent', setting('quoteIndent', 'Quote indent', length)),
        cell('Spacing', setting('quoteSpacing', 'Quote spacing', length)),
      ]),
      strip('', 'Rules', [
        cell('Height', setting('ruleHeight', 'Rule height', length)),
        cell('Spacing', setting('ruleSpacing', 'Rule spacing', length)),
      ]),
      setting('codePadding', 'Code box padding', length),
      setting('codeCaptionGap', 'Space below a code caption', length),
      setting('codeCaptionRule', 'Rule below a code caption', length),
      setting('tableCaptionPadding', 'Table caption padding', length),
      setting('equationSpacing', 'Space around display math', length),
      strip('', 'Columns', [
        cell('Gap', setting('columnsGap', 'Gap between columns', length)),
        cell('After', setting('columnsAfter', 'Space after columns', length)),
      ]),
      strip('', 'Each column', [
        cell('Padding', setting('columnPadding', 'Column padding', length)),
        cell('Border', setting('columnBorder', 'Column border', length)),
      ]),
    ],
  },
  {
    id: 'footnotes',
    title: 'Footnotes',
    pagesOnly: true,
    scope: ['footnotes'],
    // The numbering mode, the text after the number and the colours are the format's, set in the
    // template's file, not in the editor.
    settings: [
      setting('separator.enabled', 'Separator line', boolean),
      setting('separator.thickness', 'Separator thickness', length),
      setting('spacingToContent', 'Space above', length),
      setting('entrySpacing', 'Space between notes', length),
    ],
    cards: [
      { id: 'marker', title: 'Marker', path: ['marker'], style: ['font', 'emphasis'] },
      {
        id: 'text',
        title: 'Text',
        path: ['text'],
        style: ['font', 'emphasis', 'justify', 'lineHeight'],
      },
    ],
  },
  contentsSettings(null),
  {
    id: 'change-bars',
    title: 'Change bars',
    pagesOnly: true,
    scope: ['changeBars'],
    settings: [
      // Each kind's switch beside its colour.
      ...CHANGE_KINDS.map((kind) =>
        strip(kind, `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`, [
          cell('', setting('enabled', `Show ${kind}`, boolean)),
          cell(
            '',
            setting('color', `${kind.charAt(0).toUpperCase()}${kind.slice(1)} color`, color),
          ),
        ]),
      ),
      setting('side', 'Side', select(['left', 'Left'], ['right', 'Right'])),
      setting('offset', 'Offset', length),
      setting('width', 'Width', length),
    ],
  },
];
