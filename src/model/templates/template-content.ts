// A template's content as a document holds it: its stored content, with each `{{key}}` token in
// its text a live variable, and a paragraph that is only a list token, such as
// `{{table_of_contents}}`, a list of contents of its kind. `{{key}}` is the only token form. The
// images a template places from its own files are stored by asset and snapshot, never by address,
// so a host can list the assets a template needs.

import {
  type ContentMatch,
  Fragment,
  type Node as ProseMirrorNode,
  type Schema,
} from 'prosemirror-model';
import { isString } from '../../utils/value-guards.js';
import type { StoredContent, StoredNode } from '../format/document-format.js';
import { readStoredParts } from '../format/document-format-convert.js';
import type { RegionSettings, TemplateFile } from '../format/template-format.js';

const KEY = String.raw`([A-Za-z][\w.-]*)`;
const TOKEN = new RegExp(`\\{\\{\\s*${KEY}\\s*\\}\\}`, 'g');
const ONLY_TOKEN = new RegExp(`^\\{\\{\\s*${KEY}\\s*\\}\\}$`);

/** A `{{key}}` token that ends a text, as a writer types it, with the key as its first group. */
export const TYPED_VARIABLE_TOKEN = new RegExp(`\\{\\{\\s*${KEY}\\s*\\}\\}$`);

/** The list tokens a paragraph may be, and the kind of contents each is, unless a host gives others. */
export const CONTENTS_TOKENS = {
  table_of_contents: 'toc',
  list_of_figures: 'figures',
  list_of_tables: 'tables',
  list_of_code: 'codeBlocks',
  list_of_equations: 'equations',
  list_of_references: 'references',
  list_of_abbreviations: 'abbreviations',
} satisfies Readonly<Record<string, string>>;

/** How template content is read. */
export interface TemplateContentOptions {
  /**
   * The list tokens a paragraph may be, each with the kind of contents it is, in place of
   * `CONTENTS_TOKENS`; a host adds its own kinds' tokens to them.
   */
  readonly contentsTokens?: Readonly<Record<string, string>> | undefined;
}

/** Whether text shows one of the given live variable tokens, with its optional inner whitespace. */
export function hasTemplateVariable(text: string, keys: ReadonlySet<string>): boolean {
  for (const match of text.matchAll(TOKEN)) if (keys.has(match[1] ?? '')) return true;
  return false;
}

// A text node with its tokens as variables beside the text around them.
function expandText(node: ProseMirrorNode, schema: Schema): ProseMirrorNode[] {
  const variable = schema.nodes.template_variable;
  const text = node.text ?? '';
  if (!variable || !TOKEN.test(text)) return [node];
  TOKEN.lastIndex = 0;
  const parts: ProseMirrorNode[] = [];
  let last = 0;
  for (const match of text.matchAll(TOKEN)) {
    const at = match.index ?? 0;
    if (at > last) parts.push(schema.text(text.slice(last, at), node.marks));
    parts.push(variable.create({ variableKey: match[1] ?? '' }, null, node.marks));
    last = at + match[0].length;
  }
  if (last < text.length) parts.push(schema.text(text.slice(last), node.marks));
  return parts;
}

type Tokens = Readonly<Record<string, string>>;

// The known list token the entire text spells, if any.
function listToken(text: string, tokens: Tokens): string | undefined {
  if (!text) return undefined;
  const key = ONLY_TOKEN.exec(text.trim())?.[1];
  return key && Object.hasOwn(tokens, key) ? key : undefined;
}

/** The list token that a stored paragraph holds alone, as its one text node. */
export function storedListToken(
  node: StoredNode,
  tokens: Tokens = CONTENTS_TOKENS,
): string | undefined {
  const only = node.type === 'paragraph' && node.content?.length === 1 ? node.content[0] : null;
  return only?.type === 'text' ? listToken(only.text ?? '', tokens) : undefined;
}

// The text of a paragraph that holds a single text node.
const onlyParagraphText = (node: ProseMirrorNode) =>
  node.type.name === 'paragraph' && node.childCount === 1 ? node.firstChild?.text : null;

// The list of contents a paragraph that is only a list token stands for, or null.
function contentsFor(node: ProseMirrorNode, schema: Schema, tokens: Tokens) {
  const toc = schema.nodes.toc_block;
  const key = listToken(onlyParagraphText(node) ?? '', tokens);
  return toc && key ? toc.create({ tocType: tokens[key] }) : null;
}

// A node with the tokens of its own content live, as far as its type allows.
function expand(node: ProseMirrorNode, schema: Schema, tokens: Tokens | null): ProseMirrorNode {
  if (node.isText || node.isLeaf) return node;
  // Null is a page region: a list token stays visible as authored for the writer to correct.
  if (tokens === null && listToken(onlyParagraphText(node) ?? '', CONTENTS_TOKENS)) return node;
  const children: ProseMirrorNode[] = [];
  let match: ContentMatch | null = node.type.contentMatch;
  node.forEach((child) => {
    const expanded = child.isText ? null : expand(child, schema, tokens);
    const live = expanded
      ? [(tokens && contentsFor(child, schema, tokens)) ?? expanded]
      : expandText(child, schema);
    const fits = match?.matchFragment(Fragment.fromArray(live)) ?? null;
    // A token stays as it is where its parent cannot hold what it stands for: a code block and
    // math hold text only, and a list item starts with a paragraph, not a list of contents.
    const kept = fits ? live : [expanded ?? child];
    match = fits ?? match?.matchFragment(Fragment.fromArray(kept)) ?? null;
    children.push(...kept);
  });
  const content = Fragment.fromArray(children);
  // `copy` checks nothing, so content the type refuses after all leaves the node as it was read.
  return node.type.validContent(content) ? node.copy(content) : node;
}

/**
 * A template's stored content with each paragraph that is only a list token a stored list of
 * contents of its kind, read without a schema; its other tokens stay text.
 */
export function expandContentsTokens(
  content: StoredContent,
  { contentsTokens = CONTENTS_TOKENS }: TemplateContentOptions = {},
): StoredContent {
  return content.map((node) => {
    const key = storedListToken(node, contentsTokens);
    const kind = key ? contentsTokens[key] : undefined;
    return kind ? { type: 'contents', attrs: { kind } } : node;
  });
}

/** A template's stored content as a document holds it, its tokens live. */
export function readTemplateContent(
  content: readonly StoredNode[],
  schema: Schema,
  options: TemplateContentOptions = {},
): ProseMirrorNode[] {
  return readTemplateParts(content, schema, options).blocks;
}

/** Region text with its live variables and with any standalone list tokens still visible. */
export function readTemplateRegionBlocks(content: readonly StoredNode[], schema: Schema): Fragment {
  const { blocks } = readStoredParts(content, schema);
  return Fragment.fromArray(blocks.map((node) => expand(node, schema, null)));
}

/** A template section's blocks and the entries its markers cite, both with their tokens expanded. */
export function readTemplateParts(
  content: readonly StoredNode[],
  schema: Schema,
  {
    contentsTokens = CONTENTS_TOKENS,
    reservedIds,
  }: TemplateContentOptions & { reservedIds?: Iterable<string> | undefined } = {},
) {
  const { blocks, footnotes } = readStoredParts(content, schema, { reservedIds });
  return {
    blocks: blocks.map(
      (node) => contentsFor(node, schema, contentsTokens) ?? expand(node, schema, contentsTokens),
    ),
    footnotes: footnotes.map((entry) => expand(entry, schema, contentsTokens)),
  };
}

/** An asset a template's content shows. */
export interface TemplateImageRef {
  readonly fileAssetId: string;
  /** The snapshot it shows, or an empty string for the asset as it is. */
  readonly snapshotId: string;
}

/** The node types that show a stored asset, as a stored template names them. */
const IMAGE_TYPES: ReadonlySet<string> = new Set(['image', 'figure']);

const text = <V>(value: V): string => (isString(value) ? value.trim() : '');
const regions = function* (
  path: string,
  owner: { header?: RegionSettings | null; footer?: RegionSettings | null },
) {
  for (const region of ['header', 'footer'] as const) {
    const content = owner[region]?.content;
    if (content) yield [`${path}.${region}.content`, content] as const;
  }
};

// Each piece of content a template holds, with the path validation names it by.
function* contentsOf(template: TemplateFile): Generator<readonly [string, StoredContent]> {
  yield* regions('template', template);
  for (const [index, section] of (template.sections ?? []).entries()) {
    if (!section) continue;
    const path = `template.sections[${String(index)}]`;
    if (section.content) yield [`${path}.content`, section.content] as const;
    if (section.placeholder) yield [`${path}.placeholder`, section.placeholder] as const;
    yield* regions(path, section);
  }
}

// Each image node of a run of stored content, with its path.
function* imagesOf(content: StoredContent, path: string): Generator<readonly [string, StoredNode]> {
  for (const [index, node] of content.entries()) {
    const at = `${path}[${String(index)}]`;
    if (!node) continue;
    if (IMAGE_TYPES.has(node.type)) yield [at, node] as const;
    if (Array.isArray(node.content)) yield* imagesOf(node.content, `${at}.content`);
  }
}

/** The assets a template's content shows, each once, in the order the template holds them. */
export function listTemplateImageRefs(template: TemplateFile): TemplateImageRef[] {
  const refs = new Map<string, TemplateImageRef>();
  for (const [path, content] of contentsOf(template)) {
    for (const [, node] of imagesOf(content, path)) {
      const fileAssetId = text(node.attrs?.assetId);
      const snapshotId = text(node.attrs?.assetRevision);
      const key = `${fileAssetId}\u0000${snapshotId}`;
      if (fileAssetId && !refs.has(key)) refs.set(key, { fileAssetId, snapshotId });
    }
  }
  return [...refs.values()];
}

/**
 * The errors of a template's images, each naming its node: an image stored by an address rather
 * than by its asset. None when every image names its asset.
 */
export function listTemplateImageErrors(template: TemplateFile): string[] {
  const errors: string[] = [];
  for (const [path, content] of contentsOf(template)) {
    for (const [at, node] of imagesOf(content, path)) {
      if (text(node.attrs?.src)) {
        errors.push(`${at}: a template image is stored by its asset, not by an address (src)`);
      } else if (!text(node.attrs?.assetId)) {
        errors.push(`${at}: a template image must name its asset (assetId)`);
      }
    }
  }
  return errors;
}
