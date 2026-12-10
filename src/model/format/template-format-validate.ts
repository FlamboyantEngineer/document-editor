// Whether a stored template is valid: every setting is one the format knows, with a value of its
// kind, and the template's identity, references and sections are consistent. A template's content,
// such as a header, is checked against the schema when one is given.

import type { ContentMatch, Schema } from 'prosemirror-model';
import { type Fields, isBoolean, isFields, isString } from '../../utils/value-guards.js';
import { findReferenceFormatError, listReferenceFormatKeys } from '../reference-format.js';
import { listTemplateImageErrors } from '../templates/template-content.js';
import { isStoredContent } from './document-file-shape.js';
import { DOCUMENT_FORMAT_VERSION, STORED_NODE_TYPES, type StoredNode } from './document-format.js';
import { readDocumentFile, readStoredContent } from './document-format-convert.js';
import { isStoredFile, type StoredFile } from './format-upgrade.js';
import { firstBodyOnly } from './region-content.js';
import { TEMPLATE_FORMAT_VERSION, type TemplateFile } from './template-format.js';
import { pageRoomErrors } from './template-format-room.js';
import { type SettingShape, TEMPLATE_SHAPE } from './template-format-shape.js';
import {
  CUSTOM_STYLE_NAME,
  isNumberingFormat,
  isTemplateBullet,
  isTemplateColor,
  isTemplateLength,
  isTemplateLineHeight,
  isTemplatePageLength,
  isTemplateSize,
  isTemplateWeight,
  NAME_DISALLOWED,
} from './template-format-values.js';

type LooseRecord = Fields;

const TEMPLATE_ID = /^[A-Za-z0-9_-]+$/;
const SECTION_NAME = /^[a-z0-9_]+$/;
const NAME_MAX_LENGTH = 120;

/** What a template is validated against. */
export interface TemplateValidationOptions {
  /** The host's own external reference types (DOCE-SCHEMA-4.1). */
  referenceTypes?: readonly string[] | undefined;
  /** The schema a template's content is read with; without one, content is not checked. */
  schema?: Schema | undefined;
  /**
   * The resolved template it inherits, whose page and regions it takes where it sets none. Defaults
   * to the base template. Use null for a root with no inheritance.
   */
  parent?: TemplateFile | null | undefined;
}

interface Walk {
  path: string;
  errors: string[];
  contentErrors: string[];
  schema: Schema | undefined;
}

const at = (walk: Walk, path: string): Walk => ({ ...walk, path });

const isRecord = <V>(value: V): value is V & LooseRecord => isFields(value);

const isList = <V>(value: V): value is V & readonly unknown[] => Array.isArray(value);

const LEAF_CHECKS = {
  length: [isTemplateLength, 'must be a length with a unit, such as 12pt'],
  pageLength: [
    isTemplatePageLength,
    'must be an absolute length, such as 12pt or 20mm, not a font-relative one',
  ],
  size: [isTemplateSize, 'must be a font size with a unit, such as 12pt or 120%'],
  color: [isTemplateColor, 'must be a color'],
  text: [(value) => isString(value), 'must be text'],
  boolean: [(value) => isBoolean(value), 'must be true or false'],
  lineHeight: [isTemplateLineHeight, 'must be a positive number'],
  numbering: [
    isNumberingFormat,
    'must be a numbering format: up to six of 1, a, A, i or I, each with its separators',
  ],
  bullet: [isTemplateBullet, 'must be disc, circle, square, none or up to 8 characters of text'],
  weight: [isTemplateWeight, 'must be a font weight from 1 to 1000'],
  any: [() => true, ''],
} satisfies Readonly<Record<string, [<V>(value: V) => boolean, string]>>;

// The first node of a region's content that a page header or footer does not allow, such as a
// column layout, which only a section's content holds; null when the region can hold them all.
function unheldByRegion(content: readonly StoredNode[], schema: Schema): string | null {
  let match: ContentMatch | null | undefined = schema.nodes.page_header?.contentMatch;
  for (const [index, node] of readStoredContent(content, schema).entries()) {
    match = match?.matchType(node.type);
    if (match === null) {
      const name = STORED_NODE_TYPES[node.type.name]?.type ?? node.type.name;
      return `[${String(index)}]: a page header or footer does not allow ${name}`;
    }
  }
  return null;
}

function checkContent<V>(value: V, walk: Walk, region = false): void {
  const { path } = walk;
  if (!isStoredContent(value)) {
    walk.errors.push(`${path} must be a list of content`);
    return;
  }
  // Body-only content, at any depth, needs no schema to be found (DOCE-FORMAT-2.4).
  const bodyOnly = region ? firstBodyOnly(value) : null;
  if (bodyOnly) {
    walk.contentErrors.push(
      `${path}: ${bodyOnly.path}: a page header or footer does not allow ${bodyOnly.name}`,
    );
  }
  if (!walk.schema) return;
  try {
    readDocumentFile(
      { formatVersion: DOCUMENT_FORMAT_VERSION, sections: [{ content: value }] },
      walk.schema,
    );
    const unheld = region && !bodyOnly ? unheldByRegion(value, walk.schema) : null;
    if (unheld) walk.contentErrors.push(`${path}: ${unheld}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'is not valid content';
    walk.contentErrors.push(`${path}: ${message.replace(/^sections\[0\]\.content/, '')}`);
  }
}

function checkObject<V>(fields: Readonly<Record<string, SettingShape>>, value: V, walk: Walk) {
  const { path } = walk;
  if (!isRecord(value)) {
    walk.errors.push(`${path} must be an object`);
    return;
  }
  for (const [key, entry] of Object.entries(value)) {
    // Its own settings only: a key such as `constructor` names a member of every object, not one.
    const shape = Object.hasOwn(fields, key) ? fields[key] : undefined;
    if (shape) checkValue(shape, entry, at(walk, `${path}.${key}`));
    else walk.errors.push(`${path}.${key} is not a template setting`);
  }
}

function checkValue<V>(shape: SettingShape, value: V, walk: Walk): void {
  if (value === null || value === undefined) return;
  const { path } = walk;
  if (isString(shape)) {
    if (shape === 'content' || shape === 'regionContent') {
      checkContent(value, walk, shape === 'regionContent');
      return;
    }
    const [check, message] = LEAF_CHECKS[shape] ?? [() => true, ''];
    if (!check(value)) walk.errors.push(`${path} ${message}`);
    return;
  }
  if ('oneOf' in shape) {
    if (!shape.oneOf.some((option) => option === value)) {
      walk.errors.push(`${path} must be one of ${shape.oneOf.join(', ')}`);
    }
  } else if ('object' in shape) {
    checkObject(shape.object, value, walk);
  } else if ('list' in shape) {
    if (!isList(value)) walk.errors.push(`${path} must be a list`);
    else
      value.forEach((entry, index) => {
        checkValue(shape.list, entry, at(walk, `${path}[${String(index)}]`));
      });
  } else if (!isRecord(value)) {
    walk.errors.push(`${path} must be an object`);
  } else {
    for (const [key, entry] of Object.entries(value))
      checkValue(shape.record, entry, at(walk, `${path}.${key}`));
  }
}

function identityErrors(template: LooseRecord): string[] {
  const errors: string[] = [];
  if (!isString(template.id) || !TEMPLATE_ID.test(template.id)) {
    errors.push('template.id must use letters, digits, underscores or hyphens');
  }
  const name = template.name;
  if (isString(name) && name.length > NAME_MAX_LENGTH) {
    errors.push(`template.name must be at most ${String(NAME_MAX_LENGTH)} characters`);
  } else if (isString(name) && NAME_DISALLOWED.test(name)) {
    errors.push('template.name must not contain control or formatting characters');
  }
  if (isString(template.parent) && template.parent === template.id) {
    errors.push('template.parent must not be the template itself');
  }
  return errors;
}

function referenceErrors(template: LooseRecord, referenceTypes: readonly string[] = []): string[] {
  const references = isRecord(template.references) ? template.references : {};
  const keys = new Set(listReferenceFormatKeys(referenceTypes));
  const errors: string[] = [];
  for (const group of ['formats', 'links']) {
    const settings = isRecord(references[group]) ? references[group] : {};
    for (const [key, value] of Object.entries(settings)) {
      if (!keys.has(key))
        errors.push(`template.references.${group}.${key} is not a reference type`);
      const error = group === 'formats' && isString(value) ? findReferenceFormatError(value) : null;
      if (error) errors.push(`template.references.formats.${key}: ${error}`);
    }
  }
  return errors;
}

// The names of the custom styles of a scope's styles.
function customStyleErrors<V>(styles: V, at: string): string[] {
  const custom = isRecord(styles) && isRecord(styles.custom) ? styles.custom : {};
  return Object.keys(custom)
    .filter((name) => !CUSTOM_STYLE_NAME.test(name))
    .map(
      (name) =>
        `${at}.styles.custom.${name} must be named with a letter, then letters, digits, underscores or hyphens, 16 at most`,
    );
}

function sectionErrors(template: LooseRecord): string[] {
  const sections = isList(template.sections) ? template.sections : [];
  const names = new Set<string>();
  const errors: string[] = [];
  sections.forEach((section, index) => {
    const at = `template.sections[${String(index)}]`;
    const name = isRecord(section) ? section.name : undefined;
    if (!isString(name) || !SECTION_NAME.test(name)) {
      errors.push(`${at}.name must use lower-case letters, digits or underscores`);
    } else if (names.has(name)) {
      errors.push(`${at}.name is used by another section`);
    } else {
      names.add(name);
    }
    if (isRecord(section)) errors.push(...customStyleErrors(section.styles, at));
  });
  return errors;
}

// Whether a stored template the walk found no error in is of the template's shape.
const isWalkedTemplate = (
  template: StoredFile,
  errors: readonly string[],
): template is StoredFile & TemplateFile => errors.length === 0;

/**
 * The errors of a stored template, each naming its setting; none when it is valid. Parse and
 * upgrade it first (`isStoredFile`, `upgradeTemplateFile`).
 */
export function validateTemplateFile(
  stored: StoredFile | TemplateFile,
  options: TemplateValidationOptions = {},
): string[] {
  const template: StoredFile = { ...stored };
  if (template.formatVersion !== TEMPLATE_FORMAT_VERSION) {
    return [`template.formatVersion must be ${String(TEMPLATE_FORMAT_VERSION)}`];
  }
  const walk: Walk = { path: 'template', errors: [], contentErrors: [], schema: options.schema };
  const { formatVersion: _version, ...settings } = template;
  checkValue(TEMPLATE_SHAPE, settings, walk);
  return [
    ...identityErrors(template),
    ...walk.errors,
    ...walk.contentErrors,
    ...referenceErrors(template, options.referenceTypes),
    ...customStyleErrors(template.styles, 'template'),
    // Images and the room a page leaves are looked for only in settings of the right shape, which
    // the walk has checked.
    ...(isWalkedTemplate(template, walk.errors)
      ? [...listTemplateImageErrors(template), ...pageRoomErrors(template, options.parent)]
      : []),
    ...sectionErrors(template),
  ];
}

/**
 * Whether a parsed value is a valid stored template of the current format version
 * (`validateTemplateFile` finds no error in it, its content checked for its shape alone).
 */
export const isTemplateFile = (value: unknown): value is TemplateFile =>
  isStoredFile(value) && validateTemplateFile(value).length === 0;
