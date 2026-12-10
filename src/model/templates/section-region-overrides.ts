import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { isMissing, isObject } from '../../utils/value-guards.js';
import type { RegionSettings, TemplateFile, TemplateSection } from '../format/template-format.js';
import { resolveSectionRegion } from '../format/template-format-resolve.js';
import { sectionScope } from '../pagination/document-pages.js';
import { findTemplateSection } from './template-sections.js';

type Region = 'header' | 'footer';

/** The header or footer stored on a document section (DOCE-FORMAT-1.6). */
export function ownSectionRegion(section: ProseMirrorNode, region: Region): RegionSettings | null {
  const own: unknown = section.attrs[region === 'header' ? 'pageHeader' : 'pageFooter'];
  return isObject(own) ? own : null;
}

const hasGeometry = (region: RegionSettings | null) =>
  region &&
  region.inherit !== true &&
  (!isMissing(region.height) || !isMissing(region.spacingToContent));

/** The section's template scope with its stored region geometry applied, when it overrides any. */
export function sectionRegionOverrides(
  template: TemplateFile,
  section: ProseMirrorNode,
): TemplateSection | null {
  const header = ownSectionRegion(section, 'header');
  const footer = ownSectionRegion(section, 'footer');
  if (!hasGeometry(header) && !hasGeometry(footer)) return null;
  const name = sectionScope(section);
  const scope = findTemplateSection(template, name);
  const effective = (region: Region, own: RegionSettings | null) =>
    resolveSectionRegion(
      { [region]: resolveSectionRegion(template, scope, region) },
      { [region]: own },
      region,
    );
  return {
    name: name ?? '',
    ...scope,
    header: effective('header', header),
    footer: effective('footer', footer),
  };
}
