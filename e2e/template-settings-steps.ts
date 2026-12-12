// Sets a template's settings in the template editor field by field, as a writer does: each setting
// of a template becomes a step that names the editor's section, card and field for it and the
// value to give it, read from the editor's own list of settings (`TEMPLATE_SECTIONS`).

import { expect, type Locator } from '@playwright/test';
import {
  CONTENTS_KINDS,
  contentsSettings,
} from '../src/components/template-editor/contents-catalog.js';
import { TEMPLATE_SECTIONS } from '../src/components/template-editor/settings-catalog.js';
import type {
  SettingKind,
  StylePart,
  TemplateSetting,
  TemplateSettingSection,
} from '../src/components/template-editor/template-settings.js';
import type { JsonValue } from '../src/utils/value-guards.js';
import { isJsonArray, isJsonRecord, type JsonRecord, jsonRecordAt } from '../test/json.js';

type FieldKind =
  'text' | 'points' | 'number' | 'color' | 'combobox' | 'check' | 'toggle' | 'segment' | 'select';

/** One setting to set: where its field is, what kind it is, and the value. */
export interface SettingStep {
  readonly path: readonly string[];
  readonly section: string;
  readonly card?: string;
  readonly label: string;
  readonly kind: FieldKind;
  readonly value: SettingValue;
  /** What its section shows first, such as the list type and heading level of the contents. */
  readonly picks?: readonly Pick[];
}

/** A choice a section's picker makes before a setting's field shows: the picker and its option. */
export interface Pick {
  readonly label: string;
  readonly option: string;
}

/** The value a setting's field is given: a leaf of the template's JSON. */
export type SettingValue = string | number | boolean | null;

type Field = Omit<SettingStep, 'path' | 'section' | 'card'>;

const TEXT_STYLE_CARDS = new Map<string, string>([
  ['title', 'Title'],
  ...[1, 2, 3, 4, 5, 6].map(
    (level) => [`heading${String(level)}`, `Heading ${String(level)}`] as const,
  ),
  ['paragraph', 'Paragraph'],
]);

const ALIGNMENTS = new Map<string, string>([
  ['left', 'Left'],
  ['center', 'Center'],
  ['right', 'Right'],
  ['justify', 'Justify'],
]);

const SIDES = new Map<string, string>([
  ['top', 'Top'],
  ['right', 'Right'],
  ['bottom', 'Bottom'],
  ['left', 'Left'],
]);

// The field of a style's part, by its key below the style.
function styleField(key: string, value: SettingValue): Field | null {
  const fields = new Map<string, Field>(
    Object.entries({
      font: { label: 'Font', kind: 'select', value },
      size: { label: 'Size', kind: 'points', value },
      weight: { label: 'Bold', kind: 'toggle', value: Number(value) >= 600 },
      italic: { label: 'Italic', kind: 'toggle', value },
      underline: { label: 'Underline', kind: 'toggle', value },
      color: { label: 'Color', kind: 'color', value },
      alignment: { label: ALIGNMENTS.get(String(value)) ?? '', kind: 'segment', value },
      spaceBefore: { label: 'Space before', kind: 'points', value },
      spaceAfter: { label: 'Space after', kind: 'points', value },
      lineHeight: { label: 'Line height', kind: 'number', value },
      indentation: { label: 'Indentation', kind: 'text', value },
      'numbering.enabled': { label: 'Numbered', kind: 'check', value },
      'numbering.prefix': { label: 'Before the number', kind: 'text', value },
      'numbering.format': { label: 'Numbering', kind: 'combobox', value },
      'numbering.suffix': { label: 'After the number', kind: 'text', value },
    }),
  );
  return fields.get(key) ?? null;
}

// The field of a setting of a kind.
function settingField(setting: TemplateSetting, value: SettingValue): Field {
  const kind: SettingKind = setting.kind;
  const option = (options: readonly { id: string; label: string }[]) =>
    options.find((each) => each.id === value)?.label ?? String(value);
  switch (kind.type) {
    case 'select':
      return { label: setting.label, kind: 'select', value: option(kind.options) };
    case 'choice':
      return { label: option(kind.options), kind: 'segment', value };
    case 'boolean':
      return { label: setting.label, kind: 'check', value };
    case 'number':
    case 'points':
    case 'color':
      return { label: setting.label, kind: kind.type, value };
    case 'font':
      return { label: setting.label, kind: 'select', value };
    case 'numbering':
      return { label: setting.label, kind: 'combobox', value };
    default:
      return { label: setting.label, kind: 'text', value };
  }
}

function startsWith(path: readonly string[], prefix: readonly string[]): boolean {
  return prefix.every((key, index) => path[index] === key);
}

// The field of a setting below a section or card, by its path there.
function findSetting(
  settings: readonly TemplateSetting[],
  rest: readonly string[],
  value: SettingValue,
): Field | null {
  const key = rest.join('.');
  for (const setting of settings) {
    const at = setting.path.join('.');
    const { kind } = setting;
    if (kind.type === 'strip' && startsWith(rest, setting.path)) {
      const found = findSetting(kind.cells, rest.slice(setting.path.length), value);
      if (found) return found;
      continue;
    }
    if (at === key) return settingField(setting, value);
    if (setting.kind.type === 'sides' && rest.length === setting.path.length + 1)
      if (key.startsWith(`${at}.`)) {
        const side = SIDES.get(rest.at(-1) ?? '') ?? '';
        return { label: `${side} ${setting.kind.side}`, kind: 'number', value };
      }
  }
  return null;
}

// The part of a style's rows that sets a key below the style.
const PART_OF = new Map<string, readonly StylePart[]>([
  ['font', ['font']],
  ['size', ['font', 'size']],
  ['weight', ['face', 'emphasis']],
  ['italic', ['face', 'emphasis']],
  ['underline', ['face']],
  ['color', ['color']],
  ['alignment', ['align', 'justify']],
  ['spaceBefore', ['spacing']],
  ['spaceAfter', ['spacing']],
  ['lineHeight', ['lineHeight']],
  ['numbering', ['numbering']],
]);

// The field of a style's part a card has, by its key below the card.
const cardStyleField = (
  parts: readonly StylePart[],
  rest: readonly string[],
  value: SettingValue,
) =>
  PART_OF.get(rest[0] ?? '')?.some((part) => parts.includes(part))
    ? styleField(rest.join('.'), value)
    : null;

// The step that sets a setting below a section, by its path, or null when it has no field there.
function sectionStep(
  section: TemplateSettingSection,
  path: readonly string[],
  value: SettingValue,
): SettingStep | null {
  if (!startsWith(path, section.scope)) return null;
  const below = path.slice(section.scope.length);
  const own = findSetting(section.settings, below, value);
  if (own) return { path, section: section.title, ...own };
  for (const card of section.cards ?? []) {
    if (!startsWith(below, card.path)) continue;
    const inCard = below.slice(card.path.length);
    const field =
      findSetting(card.settings ?? [], inCard, value) ??
      cardStyleField(card.style ?? [], inCard, value);
    if (field) return { path, section: section.title, card: card.title, ...field };
  }
  return null;
}

// The step that sets a contents setting: the list type and heading level picked, then its field.
function contentsStep(path: readonly string[], value: SettingValue): SettingStep | null {
  const kind = path[2] === 'kinds' ? (path[3] ?? null) : null;
  const rest = path.slice(kind === null ? 2 : 4);
  const level = rest[0] === 'levels' ? Number(rest[1]) : 0;
  const step = sectionStep(contentsSettings(kind, level), path, value);
  if (!step) return null;
  const type = CONTENTS_KINDS.find(([key]) => key === kind)?.[1] ?? 'All lists';
  const picks: Pick[] = [{ label: 'List type', option: type }];
  if (rest[0] === 'levels')
    picks.push({ label: 'Heading level', option: `Heading ${String(level + 1)}` });
  return { ...step, picks };
}

// The step that sets a setting of the template, by its path.
function stepOf(path: readonly string[], value: SettingValue): SettingStep | null {
  const [top, style, ...rest] = path;
  // The paragraph's numbering has a section of its own.
  const card = top === 'styles' && style ? TEXT_STYLE_CARDS.get(style) : undefined;
  if (card && !(style === 'paragraph' && rest[0] === 'numbering')) {
    const field = styleField(rest.join('.'), value);
    return field ? { path, section: 'Text styles', card, ...field } : null;
  }
  if (top === 'styles' && style === 'custom') {
    const field = styleField(rest.slice(1).join('.'), value);
    return field ? { path, section: 'Custom styles', card: rest[0], ...field } : null;
  }
  if (top === 'styles' && style === 'contents') return contentsStep(path, value);
  for (const section of TEMPLATE_SECTIONS) {
    const step = sectionStep(section, path, value);
    if (step) return step;
  }
  return null;
}

// The settings the format holds that the editor offers no field for: the title's and headings'
// own line height, a custom style's color, and a footnote's numbering mode, text after the
// number, colors, underline and text spacing.
const NOT_OFFERED = [
  /^styles\.(title|heading[1-6])\.lineHeight$/,
  /^styles\.custom\.[^.]+\.color$/,
  /^footnotes\.(numbering|suffix|separator\.color)$/,
  /^footnotes\.(marker|text)\.(underline|color)$/,
  /^footnotes\.text\.(spaceBefore|spaceAfter)$/,
];

/** A template without the settings the editor offers no field for, as one written in it is. */
export function offeredOnly(template: JsonValue, path: readonly string[] = []): JsonValue {
  if (!isJsonRecord(template)) return template;
  return Object.fromEntries(
    Object.entries(template).flatMap(([key, child]) =>
      NOT_OFFERED.some((rule) => rule.test([...path, key].join('.')))
        ? []
        : [[key, offeredOnly(child, [...path, key])] as const],
    ),
  );
}

/** The steps that set each setting a template holds, below the keys left out. */
export function settingSteps(template: JsonValue, leftOut: readonly string[]): SettingStep[] {
  const steps: SettingStep[] = [];
  const walk = (value: JsonValue, path: string[]) => {
    if (leftOut.includes(path.join('.'))) return;
    if (isJsonRecord(value) || isJsonArray(value)) {
      for (const [key, child] of Object.entries(value)) walk(child, [...path, key]);
      return;
    }
    const step = stepOf(path, value);
    if (!step) throw new Error(`No field sets ${path.join('.')}`);
    steps.push(step);
  };
  walk(template, []);
  return steps;
}

/** The editor's section by its title. */
export const sectionOf = (panel: Locator, title: string) =>
  panel.locator('.ui-property-section').filter({
    has: panel.page().getByRole('button', { name: new RegExp(`^${title}\\b`) }),
  });

/** Opens the editor's section by its title, if it is collapsed, and returns it. */
export async function openSection(panel: Locator, title: string): Promise<Locator> {
  const section = sectionOf(panel, title);
  const trigger = section.locator('.ui-property-section__trigger');
  if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click();
  return section;
}

/** Opens every collapsed section of the editor, as a person reading all of it does. */
export async function openSections(panel: Locator): Promise<void> {
  const collapsed = panel.locator('.ui-property-section__trigger[aria-expanded="false"]');
  while ((await collapsed.count()) > 0) await collapsed.first().click();
}

/** A card of a section, by its name, which its summary follows. */
export const cardOf = (section: Locator, name: string) =>
  section.locator('.ui-property-card').filter({
    has: section.page().locator('.ui-property-card__title', { hasText: new RegExp(`^${name}$`) }),
  });

/** Opens a card of a section, by its name, and returns it. */
export async function openCard(section: Locator, name: string): Promise<Locator> {
  // A card shown inline is a group of the section's rows under its heading.
  const group = section.getByRole('group', { name, exact: true });
  if ((await group.count()) > 0) return group;
  const card = cardOf(section, name);
  const trigger = card.locator('.ui-property-card__trigger');
  if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click();
  return card;
}

/** Closes a card of a section, so its fields leave the section's other fields alone. */
export async function closeCard(section: Locator, name: string): Promise<void> {
  if ((await section.getByRole('group', { name, exact: true }).count()) > 0) return;
  const trigger = cardOf(section, name).locator('.ui-property-card__trigger');
  if ((await trigger.getAttribute('aria-expanded')) === 'true') await trigger.click();
}

// Presses a field that goes from unset to on, then off, until it shows the value: a checkbox
// with Space, as its box is drawn over it, a toggle button with a click.
async function cycle(field: Locator, value: SettingValue, key?: string) {
  const press = () => (key ? field.press(key) : field.click());
  await press();
  if (value === false) await press();
}

// What a field with points is typed as: its number of points.
const pointsOf = (value: SettingValue) => {
  const match = /^(\d+(?:\.\d+)?)pt$/.exec(String(value));
  if (!match) throw new Error(`Not in points: ${String(value)}`);
  return match[1] ?? '';
};

// Types into a field and commits it.
async function typeIn(field: Locator, text: string) {
  await field.fill(text);
  await field.press('Enter');
}

// An object left empty goes too, as the editor leaves it out.
const isGone = (entry: JsonValue) =>
  entry === '' || (isJsonRecord(entry) && Object.keys(entry).length === 0);

/**
 * A template without its empty texts, and the objects they leave empty: an emptied field
 * inherits, so a template written field by field holds none.
 */
export function withoutEmptyText(value: JsonValue): JsonValue {
  if (isJsonArray(value)) return value.map((each) => withoutEmptyText(each));
  if (!isJsonRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, entry]) => {
      const kept = withoutEmptyText(entry);
      return isGone(kept) ? [] : [[key, kept] as const];
    }),
  );
}

/** Makes a section's picks, so the fields of a step show. */
export async function pickIn(section: Locator, picks: readonly Pick[] = []): Promise<void> {
  const page = section.page();
  for (const { label, option } of picks) {
    await section.getByRole('button', { name: new RegExp(label) }).click();
    await page.getByRole('option', { name: option, exact: true }).click();
    await expect(page.getByRole('listbox')).toHaveCount(0);
  }
}

/** Sets one setting in its field, within the scope that holds its row. */
export async function setField(scope: Locator, step: SettingStep): Promise<void> {
  const { label, value } = step;
  const page = scope.page();
  switch (step.kind) {
    case 'text':
      // An emptied field inherits, so a template written field by field holds no empty text.
      return typeIn(scope.getByRole('textbox', { name: label, exact: true }), String(value));
    case 'points':
      return typeIn(scope.getByRole('textbox', { name: label, exact: true }), pointsOf(value));
    case 'number':
      return typeIn(
        scope.getByRole('textbox', { name: label, exact: true }),
        String(value).replace(/[a-z]+$/, ''),
      );
    case 'color':
      return typeIn(scope.getByRole('textbox', { name: label, exact: true }), String(value));
    case 'combobox': {
      // Enter commits a typed format, open list or not, while no format in it is picked; the list
      // then closes. While it is open it hides the rest of the panel, so Enter goes to the page.
      const field = scope.getByRole('combobox', { name: label, exact: true });
      await field.fill(String(value));
      await page.keyboard.press('Enter');
      await expect(page.getByRole('listbox')).toHaveCount(0);
      await expect(field).toHaveValue(String(value));
      return;
    }
    case 'check':
      return cycle(scope.getByRole('switch', { name: label, exact: true }), value, 'Space');
    case 'toggle':
      return cycle(scope.getByRole('button', { name: label, exact: true }), value);
    case 'segment': {
      // Pressing the segment the row sets itself, such as a new style's own alignment, inherits
      // again; an inherited one shows picked too, and pressing it sets it.
      const segment = scope.getByRole('radio', { name: label, exact: true });
      const isInherited = await segment.evaluate((element) =>
        Boolean(
          element.closest(
            '.de-template-editor__setting[data-inherited], .ui-segmented-choice[data-inherited]',
          ),
        ),
      );
      if (isInherited || !(await segment.isChecked())) await segment.click();
      return;
    }
    case 'select': {
      await scope.getByRole('button', { name: new RegExp(`${step.label}$`) }).click();
      await page.getByRole('option', { name: String(value), exact: true }).click();
      await expect(page.getByRole('listbox')).toHaveCount(0);
      return;
    }
  }
}

/**
 * Writes a template into the editor's panel field by field, as a writer does: its name, each
 * custom style added and renamed, then every setting, each card open only while its fields are
 * set. The keys left out, and the regions' content, are set elsewhere.
 */
export async function writeFields(
  settings: Locator,
  template: JsonRecord,
  leftOut: readonly string[],
): Promise<void> {
  const steps = settingSteps(template, [...leftOut, 'name', 'header.content', 'footer.content']);
  // A name is written on Enter.
  await openSections(settings);
  const name = sectionOf(settings, 'Identity').getByRole('textbox', { name: 'Name' });
  await name.fill(String(template.name));
  await name.press('Enter');
  const styles = sectionOf(settings, 'Custom styles');
  const custom = Object.keys(jsonRecordAt(template, 'styles', 'custom'));
  // A style added takes the first free name, `custom_style_1` once the one before is renamed.
  for (const name of custom) {
    await styles.getByRole('button', { name: 'Add a style' }).click();
    const added = await openCard(styles, 'custom_style_1');
    const field = added.getByRole('textbox', { name: 'Name' });
    await field.fill(name);
    await field.press('Enter');
    await expect(styles.locator('.ui-property-card__title', { hasText: name })).toHaveCount(1);
  }
  const groups = new Map<string, SettingStep[]>();
  for (const step of steps) {
    const picks = (step.picks ?? []).map((each) => each.option).join('/');
    const key = `${step.section}\u0000${picks}\u0000${step.card ?? ''}`;
    groups.set(key, [...(groups.get(key) ?? []), step]);
  }
  for (const group of groups.values()) {
    const [first] = group;
    if (!first) continue;
    const section = await openSection(settings, first.section);
    await pickIn(section, first.picks);
    const scope = first.card ? await openCard(section, first.card) : section;
    for (const step of group) await setField(scope, step);
    if (first.card) await closeCard(section, first.card);
  }
}
