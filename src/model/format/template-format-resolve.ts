// A template with the chain it inherits merged under it. A template names its parent; one that
// names none inherits the host's base template. The host loads each template from its own store; the
// one walk is driven by a synchronous or an asynchronous loader.

import { isFields, isString, requireDefined } from '../../utils/value-guards.js';
import { cloneJson } from '../clone-json.js';
import type {
  RegionSettings,
  TemplateFile,
  TemplateSection,
  TemplateStyles,
} from './template-format.js';

// Host extensions merge as ordinary data. Their keys name neither page regions nor contents
// levels. Paragraph numbering also replaces its levels together as one scheme.
function settingKey(parent: string | null, name: string): string | null {
  if (parent === null || parent === 'extensions' || (parent === 'numbering' && name === 'levels'))
    return null;
  // A host's contents-kind name is a record key, not a template setting.
  return parent === 'kinds' ? '' : name;
}

// Contents levels are kept by their place, so a template that sets one level keeps the others it
// inherits. Paragraph numbering levels describe one scheme together, so a template's list replaces
// the one it inherits whole.
function mergeLevels<V>(parent: readonly unknown[], child: V & readonly unknown[]): V {
  const merged = cloneJson(child);
  const length = Math.max(parent.length, child.length);
  for (let index = 0; index < length; index += 1)
    Reflect.set(merged, index, mergeValue(parent[index], child[index], ''));
  return merged;
}

// The merge into a copy: a value over the one it inherits. Each object setting starts as a copy of
// the inherited one, in its order, and takes each of its own settings merged over it.
function mergeValue<V>(
  parent: V | null | undefined,
  child: V | null | undefined,
  key: string | null,
): V | null | undefined {
  if (child === null || child === undefined) return cloneJson(parent);
  if ((key === 'header' || key === 'footer') && isFields(child) && child.inherit === true)
    return cloneJson(parent);
  if (key === 'levels' && Array.isArray(parent) && Array.isArray(child)) {
    const inherited: readonly unknown[] = parent;
    return mergeLevels(inherited, child);
  }
  if (!isFields(parent) || !isFields(child)) return cloneJson(child);
  const merged = cloneJson(parent);
  for (const name of Object.keys(child)) {
    const inherited = Object.hasOwn(parent, name) ? parent[name] : undefined;
    Reflect.set(merged, name, mergeValue(inherited, child[name], settingKey(key, name)));
  }
  return merged;
}

/**
 * Settings over the settings they inherit, into a copy, by the template inheritance rule: a
 * section's styles over the template's, for example. Nothing when neither sets any.
 */
export function mergeTemplateSettings<T>(inherited: T, own: T | null | undefined): T;
export function mergeTemplateSettings<T>(
  inherited: T | null | undefined,
  own: T | null | undefined,
): T | null | undefined;
export function mergeTemplateSettings<T>(
  inherited: T | null | undefined,
  own: T | null | undefined,
): T | null | undefined {
  return mergeValue(inherited, own, '');
}

const HEADING_KEYS = [
  'heading1',
  'heading2',
  'heading3',
  'heading4',
  'heading5',
  'heading6',
] as const;

/**
 * A scope's own styles with each heading level that sets no numbering format taking the format of
 * the nearest higher level these styles set, into a copy, so styles that number heading 1 `A.1.1.`
 * number heading 2 `A.1.` before anything they inherit applies.
 */
export function withInheritedHeadingFormats(
  styles: TemplateStyles | null | undefined,
): TemplateStyles | null | undefined {
  if (!styles) return styles;
  const filled = cloneJson(styles);
  let format: string | null = null;
  for (const key of HEADING_KEYS) {
    const own = filled[key]?.numbering?.format;
    // An empty format numbers nothing, so it passes nothing down.
    if (isString(own)) format = own || null;
    else if (format !== null)
      filled[key] = { ...filled[key], numbering: { ...filled[key]?.numbering, format } };
  }
  return filled;
}

// A template's reference formats without the blank ones, which inherit the parent's format rather
// than clear it.
function withoutBlankFormats(template: TemplateFile): TemplateFile['references'] {
  const { references } = template;
  const formats = references?.formats;
  if (!references || !formats) return references;
  const kept = Object.entries(formats).filter(
    ([, format]) => !isString(format) || format.trim() !== '',
  );
  return { ...references, formats: Object.fromEntries(kept) };
}

/**
 * A template over its parent, into a copy. A setting that is absent or null takes the parent's, as
 * does a reference format left blank,
 * objects merge setting by setting, a list replaces the parent's list whole except a list of
 * contents levels, which merges level by level, a header or footer that asks to inherit takes the
 * parent's, and any other value is the template's own. A heading level the template leaves without
 * a numbering format first takes the nearest higher level's it sets (`withInheritedHeadingFormats`).
 */
export function mergeTemplateFiles(parent: TemplateFile | null, child: TemplateFile): TemplateFile {
  const own: TemplateFile = {
    ...child,
    styles: withInheritedHeadingFormats(child.styles),
    references: withoutBlankFormats(child),
  };
  // A template of its own always gives a merged template.
  const merged = requireDefined(mergeValue(parent, own, ''), 'merged template');
  merged.id = child.id;
  merged.parent = child.parent ?? null;
  return merged;
}

/**
 * A section's page header or footer: the template's when the section has none or inherits, else the
 * section's settings over the template's, field by field, so a section that sets only a height
 * keeps the template's content.
 */
export function resolveSectionRegion(
  template: Pick<TemplateFile, 'header' | 'footer'>,
  section: Pick<TemplateSection, 'header' | 'footer'> | null | undefined,
  region: 'header' | 'footer',
): RegionSettings | null {
  const own = section?.[region];
  const inherited = template[region] ?? null;
  if (!own || own.inherit === true) return inherited;
  return mergeTemplateSettings(inherited, own);
}

/** A template a loader found by id, or nothing when there is none. */
export type LoadedTemplate = TemplateFile | null | undefined;

/** Loads a template by id; a stored one is read first (`isTemplateFile`). */
export type TemplateLoader = (templateId: string) => LoadedTemplate;

/** Loads the parent a template names, by id, or nothing when there is none. */
export type TemplateParentLoader = (
  templateId: string,
) =>
  | Pick<TemplateFile, 'parent'>
  | null
  | undefined
  | Promise<Pick<TemplateFile, 'parent'> | null | undefined>;

/** Loads a template by id, possibly later. */
export type AsyncTemplateLoader = (templateId: string) => LoadedTemplate | Promise<LoadedTemplate>;

/** How a template's chain is resolved. */
export interface TemplateResolutionOptions<Loader = TemplateLoader> {
  /** Loads a template by id: the template, or nothing when there is none. */
  loadTemplate: Loader;
  /** The template every template without a parent inherits, unless it is that template. */
  baseTemplateId?: string | null | undefined;
}

// The one resolution walk: it yields each template id it needs and is resumed with the loaded
// template, so a synchronous and an asynchronous loader drive the same steps.
function* resolutionWalk(
  template: TemplateFile,
  options: Pick<TemplateResolutionOptions, 'baseTemplateId'>,
): Generator<string, TemplateFile, LoadedTemplate> {
  const chain: TemplateFile[] = [template];
  const visited = new Set([template.id]);
  for (;;) {
    const last = requireDefined(chain.at(-1), 'chain.at(-1)');
    const base = options.baseTemplateId ?? null;
    const parentId = last.parent || (base && last.id !== base ? base : null);
    if (!parentId || visited.has(parentId)) break;
    visited.add(parentId);
    const parent = yield parentId;
    if (!parent) break;
    chain.push(parent);
  }
  return requireDefined(
    chain.reduceRight<TemplateFile | null>(
      (inherited, entry) => mergeTemplateFiles(inherited, entry),
      null,
    ),
    'chain.reduceRight<TemplateFile | null>( (inherited, entry...',
  );
}

/**
 * A template with its chain merged under it: its parent's, and so on, ending at the base template.
 * A chain that comes back to a template it already holds stops there, and a template the loader
 * does not find ends it.
 */
export function resolveTemplateFile(
  template: TemplateFile,
  options: TemplateResolutionOptions,
): TemplateFile {
  const walk = resolutionWalk(template, options);
  let step = walk.next();
  while (!step.done) step = walk.next(options.loadTemplate(step.value));
  return step.value;
}

/** `resolveTemplateFile` with an asynchronous loader. */
export async function resolveTemplateFileAsync(
  template: TemplateFile,
  options: TemplateResolutionOptions<AsyncTemplateLoader>,
): Promise<TemplateFile> {
  const walk = resolutionWalk(template, options);
  let step = walk.next();
  while (!step.done) step = walk.next(await options.loadTemplate(step.value));
  return step.value;
}

function* parentCycleWalk(
  templateId: string,
  parentId: string | null,
): Generator<string, boolean, Pick<TemplateFile, 'parent'> | null | undefined> {
  const visited = new Set<string>();
  let cursor = parentId;
  while (cursor) {
    if (cursor === templateId) return true;
    if (visited.has(cursor)) return false;
    visited.add(cursor);
    const parent = yield cursor;
    cursor = parent?.parent || null;
  }
  return false;
}

/** Whether giving a template this parent would make its chain come back to it. */
export function hasTemplateParentCycle(
  templateId: string,
  parentId: string | null,
  loadTemplate: (templateId: string) => Pick<TemplateFile, 'parent'> | null | undefined,
): boolean {
  const walk = parentCycleWalk(templateId, parentId);
  let step = walk.next();
  while (!step.done) step = walk.next(loadTemplate(step.value));
  return step.value;
}

/** `hasTemplateParentCycle` with an asynchronous loader. */
export async function hasTemplateParentCycleAsync(
  templateId: string,
  parentId: string | null,
  loadTemplate: TemplateParentLoader,
): Promise<boolean> {
  const walk = parentCycleWalk(templateId, parentId);
  let step = walk.next();
  while (!step.done) step = walk.next(await loadTemplate(step.value));
  return step.value;
}
