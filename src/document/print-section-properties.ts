import type { Node as ProseMirrorNode } from 'prosemirror-model';
import {
  findTemplateSection,
  getTemplateProperties,
  hasNumberingRestart,
  type TemplateFile,
} from '../model/index.js';
import { sectionScope } from '../model/pagination/document-pages.js';
import { sectionRegionOverrides } from '../model/templates/section-region-overrides.js';
import type { PrintElement } from './print-tree.js';

/** A printed section's template properties, including its stored page-region geometry. */
export function printSectionProperties(
  element: PrintElement,
  node: ProseMirrorNode,
  template: TemplateFile,
): void {
  const section =
    sectionRegionOverrides(template, node) ?? findTemplateSection(template, sectionScope(node));
  if (!section) return;
  const properties = Object.entries(getTemplateProperties(template, { section }));
  element.attrs.set('style', properties.map(([key, value]) => `${key}: ${value}`).join('; '));
  if (hasNumberingRestart(section)) element.attrs.set('data-numbering', 'restart');
}
