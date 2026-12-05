// A template section's own styles as Word's: each paragraph style the section's styles change, with
// the whole of what it sets through the styles it is based on, under an id led by the section's
// prefix and based on the template's style of the same id, so a reader knows it for that style.
// The section's paragraphs, and its header's and footer's, take those styles instead.

import type { TemplateFile, TemplateStyles, TextSettings } from '../template-format.js';
import { type ParagraphStyle, paragraphStyleList, writeParagraphStyle } from './styles.js';
import type { ParagraphExtras } from './word-properties.js';

/** A section scope's own paragraph styles, and the id each of the template's styles takes in it. */
export interface ScopedStyles {
  readonly styles: readonly ParagraphStyle[];
  readonly ids: ReadonlyMap<string, string>;
}

/** A template section whose styles the writer writes: its name, styles and style id prefix. */
interface StyleScope {
  readonly name: string;
  readonly prefix: string;
  readonly styles: TemplateStyles;
}

/** No scoped styles: the template's own. */
export const TEMPLATE_STYLES: ScopedStyles = { styles: [], ids: new Map() };

// The settings over others, leaving what they do not set.
function over<T extends object>(under: T, own: T | null | undefined): T {
  const merged = { ...under, ...own };
  // A setting the own settings leave null or undefined keeps the one beneath, or none.
  for (const key of Object.keys(own ?? {})) {
    const value: unknown = Object.getOwnPropertyDescriptor(merged, key)?.value;
    if (value !== null && value !== undefined) continue;
    const kept = Object.getOwnPropertyDescriptor(under, key);
    if (kept) Object.defineProperty(merged, key, kept);
    else Reflect.deleteProperty(merged, key);
  }
  return merged;
}

interface Flat {
  readonly text: TextSettings;
  readonly extras: ParagraphExtras;
}

// A style with what the styles it is based on set beneath its own, as Word resolves it.
function flatten(
  style: ParagraphStyle | undefined,
  byId: ReadonlyMap<string, ParagraphStyle>,
): Flat {
  const chain: ParagraphStyle[] = [];
  for (let at = style; at && !chain.includes(at) && chain.length < 10;) {
    chain.unshift(at);
    at = at.basedOn === null ? undefined : byId.get(at.basedOn ?? 'Normal');
  }
  return chain.reduce<Flat>(
    (flat, link) => ({ text: over(flat.text, link.text), extras: over(flat.extras, link.extras) }),
    { text: {}, extras: {} },
  );
}

// What a flattened style writes, without its id, name and parent.
const written = (flat: Flat) =>
  writeParagraphStyle({ id: '', name: '', text: flat.text, extras: flat.extras, basedOn: null });

// The caption styles, which the editor draws in the document's text color, not in the color a
// section gives its paragraphs: a section's caption takes its own color, else the template's.
const CAPTIONS = new Set(['Caption', 'TableCaption', 'CodeCaption']);

function captionFlat(
  style: ParagraphStyle,
  own: ReadonlyMap<string, ParagraphStyle>,
  inherited: ReadonlyMap<string, ParagraphStyle>,
): Flat {
  const flat = flatten(style, own);
  const captions = new Map([...own].filter(([id]) => CAPTIONS.has(id)));
  const template = flatten(inherited.get(style.id), inherited);
  const color = flatten(style, captions).text.color ?? template.text.color;
  return { ...flat, text: { ...flat.text, color } };
}
const byId = (list: readonly ParagraphStyle[]) => new Map(list.map((style) => [style.id, style]));

/** The paragraph styles a template section changes, under its prefix; none when it changes none. */
export function scopeStyles(template: TemplateFile, scope: StyleScope): ScopedStyles {
  const inherited = byId(paragraphStyleList(template, template.styles ?? {}));
  const own = byId(paragraphStyleList(template, scope.styles));
  const styles: ParagraphStyle[] = [];
  const ids = new Map<string, string>();
  for (const style of own.values()) {
    const flat = CAPTIONS.has(style.id) ? captionFlat(style, own, inherited) : flatten(style, own);
    if (written(flat) === written(flatten(inherited.get(style.id), inherited))) continue;
    const id = `${scope.prefix}${style.id}`;
    ids.set(style.id, id);
    styles.push({ id, name: `${style.name} (${scope.name})`, ...flat, basedOn: style.id });
  }
  return { styles, ids };
}

/**
 * Written blocks with each paragraph in its scoped style: a style the section changes takes the
 * section's, and a paragraph with no style its scoped `Normal` when the section changes that.
 */
export function applyScopedStyles(xml: string, scoped: ScopedStyles): string {
  const { ids } = scoped;
  if (!ids.size) return xml;
  const styled = xml.replaceAll(/<w:pStyle w:val="([^"]+)"\/>/g, (element, id: string) => {
    const scopedId = ids.get(id);
    return scopedId ? `<w:pStyle w:val="${scopedId}"/>` : element;
  });
  const normal = ids.get('Normal');
  if (!normal) return styled;
  const style = `<w:pStyle w:val="${normal}"/>`;
  return styled
    .replaceAll('<w:p/>', `<w:p><w:pPr>${style}</w:pPr></w:p>`)
    .replaceAll(/<w:p>(?!<w:pPr>)/g, `<w:p><w:pPr>${style}</w:pPr>`)
    .replaceAll(/<w:p><w:pPr>(?!<w:pStyle )/g, `<w:p><w:pPr>${style}`);
}
