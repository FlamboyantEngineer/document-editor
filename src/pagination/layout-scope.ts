import type { Attrs, Node as ProseMirrorNode } from 'prosemirror-model';
import { type PageRegionMetrics, pageRegionMetrics } from '../layout-engine/blocks/metrics.js';
import type { BlockPlace } from '../layout-engine/blocks/types.js';
import type { TemplateFile } from '../model/index.js';
import { sectionScope } from '../model/pagination/document-pages.js';
import { sectionRegionOverrides } from '../model/templates/section-region-overrides.js';
import { isObject } from '../utils/value-guards.js';

interface SectionGeometry {
  readonly name: string | null;
  readonly regions: PageRegionMetrics;
  readonly key: string;
}

/** The name of the template scope and, for a stored geometry override, the document section's room. */
export type LayoutScope = string | null | SectionGeometry;

const scopes = new WeakMap<TemplateFile, WeakMap<Attrs, LayoutScope>>();

/** The scope a document section lays out in, including its persisted region geometry. */
export function layoutScope(template: TemplateFile, section: ProseMirrorNode): LayoutScope {
  let bySection = scopes.get(template);
  if (!bySection) scopes.set(template, (bySection = new WeakMap()));
  const held = bySection.get(section.attrs);
  if (held !== undefined) return held;
  const name = sectionScope(section);
  const override = sectionRegionOverrides(template, section);
  if (!override) {
    bySection.set(section.attrs, name);
    return name;
  }
  const regions = pageRegionMetrics(template, override);
  const key = JSON.stringify([name, regions]);
  const measured = { name, regions, key };
  bySection.set(section.attrs, measured);
  return measured;
}

/** What a kept measurement must match, independently of the document or section node identity. */
export const layoutScopeKey = (scope: LayoutScope): string =>
  isObject(scope) ? scope.key : (scope ?? '');

/** The template scope the section's text styles come from. */
export const layoutScopeName = (scope: LayoutScope): string | null =>
  isObject(scope) ? scope.name : scope;

/** The geometry a block or region takes from its document section. */
export function blockPlace(
  scope: LayoutScope,
  widthOf: (scope: string | null) => number,
): BlockPlace {
  const name = layoutScopeName(scope);
  return {
    width: widthOf(name),
    scope: name,
    regionMetrics: isObject(scope) ? scope.regions : undefined,
  };
}
