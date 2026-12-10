// The pages' recorded layout inputs besides the document, as one key (DOCE-PAGINATION-13.12).
// Each input is named, so a difference says which input it is.

import type { FontFaceFile, FontFiles } from '../host/font-adapters.js';
import {
  getDocumentLanguage,
  LAYOUT_RULES,
  type LayoutRule,
  type LayoutRules,
  type ResolvedFootnoteSettings,
  type TemplateFile,
} from '../model/index.js';
import type { CodeLineNumbers } from '../model/pagination/code-lines.js';
import { familyKey, fontFaceKey, uniqueFontFaces } from '../utils/font-keys.js';
import { segmentationFingerprint } from '../utils/segmentation.js';
import { fnv, stableKey } from '../utils/stable-key.js';
import { isNumber } from '../utils/value-guards.js';
import { portableTemplateOf } from './served-template.js';
import { pageTemplateKey } from './template-layout-key.js';
import type { TextEngineOptions } from './text-engine-types.js';

/** The release of the Pretext fork the engine breaks lines with; a test checks it is installed. */
export const PRETEXT_RELEASE = '1.0.0-fe.10';

/** The release of harfbuzzjs whose glue the measurer shapes through; a test checks it too. */
export const HARFBUZZJS_RELEASE = '1.6.4';

/** The inputs a layout was made from, each as a short key. */
export interface LayoutInputs {
  /**
   * The served faces by family, weight, style, range and bytes, without exact duplicates: each
   * family's faces in precedence order, the families by name, and the family served first, which
   * a font none of whose families is served falls back to.
   */
  readonly fonts: string;
  /** The family each generic keyword stands for, by its name as CSS matches it. */
  readonly generics: string;
  readonly pretext: string;
  readonly shaper: string;
  /** The math layouter's own key; empty without one. */
  readonly math: string;
  /** A hash of the resolved template with portable font family names. */
  readonly template: string;
  /** The footnote numbering used in place of the template's, when different. */
  readonly footnoteNumbering?: ResolvedFootnoteSettings['numbering'] | undefined;
  readonly language: string;
  /** How suggestions are shown, which decides the room they take. */
  readonly markup: string;
  /** Which code shows a gutter of line numbers. */
  readonly codeLineNumbers: string;
  /** The runtime's segmentation data (`segmentationFingerprint`). */
  readonly segmentation: string;
  /**
   * The host's layout rules: the types they size, each with its rule's `sizeKey`, and those whose
   * rule keeps the block with a heading, ends the page or splits it.
   */
  readonly rules: string;
  /** The node types the host draws with views of its own, which take no room unless sized. */
  readonly hostViews: string;
  /**
   * The text atoms not laid out as text: none since every one is (DOCE-PAGINATION-9.5), so always
   * empty, kept so the keys recorded before stay equal.
   */
  readonly refusedTextAtoms: string;
}

// The version of the library's own layout in the key's prefix: moved by hand whenever the same
// inputs lay a document out on other pages, or the key is made otherwise.
const LAYOUT_KEY_VERSION = 28;

// FNV-1a, 32 bits, as eight hex digits.
const hashText = (text: string, seed?: number) => fnv(text, seed).toString(16).padStart(8, '0');

// A template is hashed once for as long as it is kept, however many layouts read it.
const templateHashes = new WeakMap<TemplateFile, string>();

function templateHash(template: TemplateFile): string {
  let hash = templateHashes.get(template);
  if (hash === undefined) {
    hash = hashText(stableKey(template));
    templateHashes.set(template, hash);
  }
  return hash;
}

// What a host's rules lay blocks out by, the same on every machine running the same host code: the
// types they size with their sizeKeys (a function's identity differs by runtime), and the types
// kept with a heading, ending a page or split by a rule of the host's.
function sizedRevision(rule: LayoutRule) {
  const { size, sizeKey } = rule;
  if (!size) return null;
  if (isNumber(sizeKey)) return ['number', Object.is(sizeKey, -0) ? '-0' : String(sizeKey)];
  if (sizeKey === undefined) return [];
  return ['string', sizeKey];
}

function rulesKey(rules: LayoutRules | undefined): string {
  const keys = Object.entries(rules ?? {}).flatMap(([type, rule]) => {
    const sized = sizedRevision(rule);
    const kept = Boolean(rule.keepsWithHeading);
    const ends = Boolean(rule.endsPage);
    const splits = Boolean(rule.split);
    return sized || kept || ends || splits ? [[type, sized, kept, ends, splits] as const] : [];
  });
  keys.sort(([one], [other]) => (one < other ? -1 : 1));
  return keys.length ? hashText(JSON.stringify(keys)) : '';
}

const namesKey = (names: Iterable<string>) => [...new Set(names)].sort().join(',');

// Only the order of a family's faces and the first family served decide a layout, so faces served
// in another order of families, again, or under another spelling of a family give the same key.
function fontsKey(faces: readonly FontFaceFile[]): string {
  const families = new Map<string, string[]>();
  for (const face of uniqueFontFaces(faces, fontFaceKey)) {
    const family = familyKey(face.family);
    const key = fontFaceKey(face);
    const keys = families.get(family);
    if (keys) keys.push(key);
    else families.set(family, [key]);
  }
  const fallback = faces[0] ? familyKey(faces[0].family) : '';
  const sorted = [...families].sort(([a], [b]) => (a < b ? -1 : 1));
  return hashText([`fallback=${fallback}`, ...sorted.flatMap(([, keys]) => keys)].join('\n'));
}

/** What a layout's inputs are, from the engine's own. */
export function layoutInputs(input: {
  readonly fonts: FontFiles | null;
  readonly template: TemplateFile;
  readonly language: string;
  readonly markup: string;
  readonly codeLineNumbers: CodeLineNumbers;
  readonly math: string | null;
  readonly rules?: LayoutRules | undefined;
  readonly hostViews?: readonly string[] | undefined;
}): LayoutInputs {
  const generics = Object.entries(input.fonts?.generics ?? {})
    .map(([keyword, family]): [string, string] => [keyword, familyKey(family)])
    .sort(([a], [b]) => (a < b ? -1 : 1));
  const numbering = input.codeLineNumbers;
  return {
    fonts: fontsKey(input.fonts?.faces ?? []),
    generics: hashText(JSON.stringify(generics)),
    pretext: PRETEXT_RELEASE,
    shaper: `harfbuzzjs-${HARFBUZZJS_RELEASE}`,
    math: input.math ?? '',
    template: templateHash(portableTemplateOf(input.template)),
    language: input.language,
    markup: input.markup,
    codeLineNumbers: numbering === 'linked' ? numbering : numbering ? 'on' : 'off',
    segmentation: segmentationFingerprint(),
    rules: rulesKey(input.rules),
    hostViews: namesKey(input.hostViews ?? []),
    refusedTextAtoms: '',
  };
}

/** The one key of a layout's inputs: equal for equal inputs, in any runtime; 64 bits of hash. */
export function layoutInputsKey(inputs: LayoutInputs): string {
  const text = stableKey(inputs);
  return `${String(LAYOUT_KEY_VERSION)}-${hashText(text)}${hashText(text, 0x05_0c_5d_1f)}`;
}

/** The layout rules the engine sizes nodes by: the host's, else the library's own (`LAYOUT_RULES`). */
export function rulesOf(options: TextEngineOptions): () => LayoutRules {
  return () => options.layoutRules?.() ?? LAYOUT_RULES;
}

/** An engine's template and fonts, and what its layout depends on besides the document. */
export function engineSources(options: TextEngineOptions) {
  const { template, language = getDocumentLanguage(null, template) } = options;
  const fonts = () => options.fonts?.() ?? null;
  return {
    template,
    fonts,
    language,
    inputs: (latestTemplate = template) =>
      layoutInputs({
        fonts: fonts(),
        template:
          pageTemplateKey(latestTemplate) === pageTemplateKey(template) ? latestTemplate : template,
        language,
        markup: options.markup?.() ?? 'all',
        codeLineNumbers: options.codeLineNumbers ?? false,
        math: options.mathLayouter?.()?.key ?? null,
        rules: rulesOf(options)(),
        hostViews: options.hostViews,
      }),
  };
}
