// The settings two versions of a document hold otherwise (DOCE-VERSIONS-1.14): the document's own
// (its language, direction and stored variable texts) and each section's (its name, whether it may
// be edited, its style variables and its own page header and footer, text included). Sections are
// paired by their place, as a section keeps no element id; a section only one version holds shows
// through its blocks.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { stableKey } from '../utils/stable-key.js';
import { isJsonObject, isJsonValue, isString, type JsonValue } from '../utils/value-guards.js';
import { diffText } from './text-diff.js';
import type { VersionChange } from './version-compare.js';

/** A setting a version comparison reports, and where it is. */
export interface VersionSetting {
  /** The document's own setting, or a section's. */
  readonly place: 'document' | 'section';
  /** For a section's setting: its place among the sections, from 0. */
  readonly section: number | null;
  /** For a section's setting: the section's name in the newer version, else in the older. */
  readonly sectionName: string | null;
  /**
   * The setting: a document's `language`, `direction` or `values`; a section's `sectionName`,
   * `editable`, `sectionCssVars`, `pageHeader` or `pageFooter`.
   */
  readonly name: VersionSettingName;
}

// A setting a version comparison reports, by its attribute's name.
type VersionSettingName = (typeof DOCUMENT_SETTINGS)[number] | (typeof SECTION_SETTINGS)[number];

const DOCUMENT_SETTINGS = ['language', 'direction', 'values'] as const;
const SECTION_SETTINGS = [
  'sectionName',
  'editable',
  'sectionCssVars',
  'pageHeader',
  'pageFooter',
] as const;
const REGIONS: ReadonlySet<VersionSettingName> = new Set(['pageHeader', 'pageFooter']);

// A node's setting as stored JSON; a value that is not JSON reads as none.
function settingOf(node: ProseMirrorNode, name: VersionSettingName): JsonValue {
  const value: unknown = node.attrs[name];
  return isJsonValue(value) ? value : null;
}

// The text of a stored node and the nodes it holds.
function textOf(node: JsonValue): string {
  if (!isJsonObject(node)) return '';
  const own = isString(node.text) ? node.text : '';
  return Array.isArray(node.content) ? own + node.content.map(textOf).join('') : own;
}

// The text a stored region holds, a line for each of its blocks.
function regionText(value: JsonValue): string {
  if (!isJsonObject(value) || !Array.isArray(value.content)) return '';
  return value.content.map(textOf).join('\n');
}

// A setting's value as a change reads it: a region's text, a text as it is, anything else as JSON.
function readable(name: VersionSettingName, value: JsonValue): string {
  if (REGIONS.has(name)) return regionText(value);
  if (isString(value)) return value;
  return value === null ? '' : stableKey(value);
}

function settingChange(
  setting: VersionSetting,
  { older, newer }: { older: JsonValue; newer: JsonValue },
): VersionChange {
  const text = readable(setting.name, newer);
  const previousText = readable(setting.name, older);
  return {
    kind: 'settings',
    id: null,
    parts: [],
    at: null,
    text,
    previousText,
    segments: text === previousText ? [] : diffText(previousText, text),
    positions: [],
    setting,
  };
}

const sectionsOf = (doc: ProseMirrorNode) => {
  const sections: ProseMirrorNode[] = [];
  doc.forEach((node) => {
    if (node.type.name === 'page_section') sections.push(node);
  });
  return sections;
};

const sameValue = (a: JsonValue, b: JsonValue) => stableKey(a) === stableKey(b);

/**
 * The settings changes from an older version of a document to a newer one: one for each document
 * setting, and each setting of a section both versions hold at the same place, whose value differs.
 */
export function compareVersionSettings(
  older: ProseMirrorNode,
  newer: ProseMirrorNode,
): VersionChange[] {
  const changes: VersionChange[] = [];
  for (const name of DOCUMENT_SETTINGS) {
    const values = { older: settingOf(older, name), newer: settingOf(newer, name) };
    if (sameValue(values.older, values.newer)) continue;
    const setting = { place: 'document' as const, section: null, sectionName: null, name };
    changes.push(settingChange(setting, values));
  }
  const [before, after] = [sectionsOf(older), sectionsOf(newer)];
  after.forEach((section, index) => {
    const previous = before[index];
    if (!previous) return;
    const named = settingOf(section, 'sectionName') ?? settingOf(previous, 'sectionName');
    for (const name of SECTION_SETTINGS) {
      const values = { older: settingOf(previous, name), newer: settingOf(section, name) };
      if (sameValue(values.older, values.newer)) continue;
      const sectionName = isString(named) ? named : null;
      const setting = { place: 'section' as const, section: index, sectionName, name };
      changes.push(settingChange(setting, values));
    }
  });
  return changes;
}
