// Whether a value is a stored document of the current format, its shape checked all the way down:
// what a host reads from storage is checked here before `readDocumentFile` reads it
// (DOCE-FORMAT-1.1). The reader then checks what the shape cannot: the node types the schema
// knows, their attributes and where they may stand.

import { isBoolean, isFields, isMissing, isString } from '../../utils/value-guards.js';
import { isDocumentValues, isTextDirection } from '../document-values.js';
import {
  DOCUMENT_FORMAT_VERSION,
  type DocumentFile,
  type StoredContent,
  type StoredSection,
} from './document-format.js';
import { isStoredNode } from './stored-node-shape.js';
import type { RegionSettings, TemplatePin } from './template-format.js';

const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);

// A value that may be left out or null, or else is of the kind `is` accepts.
const optional = <V>(value: V, is: (each: V) => boolean): boolean => isMissing(value) || is(value);

/** Whether a value is stored content: a list of stored nodes. */
export const isStoredContent = (value: unknown): value is StoredContent =>
  isList(value) && value.every(isStoredNode);

/** Whether a value is a page header's or footer's settings, with its stored content. */
export const isRegionSettings = (value: unknown): value is RegionSettings =>
  isFields(value) &&
  optional(value.content, isStoredContent) &&
  optional(value.height, isString) &&
  optional(value.spacingToContent, isString) &&
  optional(value.inherit, isBoolean);

/** Whether a value pins a template by id and optionally by revision. */
export const isTemplatePin = (value: unknown): value is TemplatePin =>
  isFields(value) && isString(value.id) && optional(value.revision, isString);

const isStoredSection = (value: unknown): value is StoredSection =>
  isFields(value) &&
  optional(value.id, isString) &&
  optional(value.name, isString) &&
  optional(value.editable, isBoolean) &&
  optional(value.header, isRegionSettings) &&
  optional(value.footer, isRegionSettings) &&
  isStoredContent(value.content);

/**
 * Whether a value is a stored document of the current format version (`DocumentFile`), as
 * `readDocumentFile` reads one: its settings of the right kinds and its sections' content stored
 * nodes. Upgrade an earlier version first (`upgradeDocumentFile`).
 */
export const isDocumentFile = (value: unknown): value is DocumentFile =>
  isFields(value) &&
  value.formatVersion === DOCUMENT_FORMAT_VERSION &&
  optional(value.template, isTemplatePin) &&
  optional(value.language, isString) &&
  optional(value.direction, isTextDirection) &&
  optional(value.values, isDocumentValues) &&
  isList(value.sections) &&
  value.sections.every(isStoredSection);
