// A stored document as a word processing document (Office Open XML), faithful to its template: the
// template's styles, heading and paragraph numbering, each section's page size, orientation and
// margins with its page header and footer, lists on the template's bullets and numbers, tables,
// footnotes numbered as the template numbers them, and the comment threads the host passes. Its
// suggestions are accepted or rejected by the writers' rule. The parts are written by the modules
// in `docx/`, by the style ids and numbering names a reader shares (FORMAT §5).

import type { ContentsLabels } from '../contents/contents-labels.js';
import { catalogDocument } from '../contents/document-catalog.js';
import { canonicalLanguage, FALLBACK_LANGUAGE } from '../document-values.js';
import { createDocumentSchema } from '../schema/document-schema.js';
import { BASE_TEMPLATE } from '../templates/base-template.js';
import { templateScopeStyles } from '../templates/template-properties.js';
import { resolveFootnoteSettings } from '../templates/template-scopes.js';
import type { DocumentFile, StoredNode } from './document-format.js';
import { readDocumentFile } from './document-format-convert.js';
import { writeBlocks } from './docx/blocks.js';
import { createBookmarks } from './docx/bookmarks.js';
import { createWordComments, type WordCommentOptions, writeCommentParts } from './docx/comments.js';
import { type Counting, startSectionCounting } from './docx/counting.js';
import { writeFootnotesPart, writeSettingsPart, type WrittenFootnote } from './docx/notes.js';
import { createWordNumbering, writeNumberingPart } from './docx/numbering.js';
import {
  CONTENT_TYPES,
  type PackagePart,
  type PartRelationship,
  partRelationships,
  RELATIONSHIP_KINDS,
  writeContentTypes,
  writeRelationships,
} from './docx/package.js';
import { createPictures, type DocxImages } from './docx/pictures.js';
import { writeRegionPart } from './docx/regions.js';
import {
  applyScopedStyles,
  type ScopedStyles,
  scopeStyles,
  TEMPLATE_STYLES,
} from './docx/section-styles.js';
import {
  endSection,
  resolveSectionScope,
  type SectionParts,
  sectionProperties,
  type SectionScope,
  sectionTextWidth,
} from './docx/sections.js';
import { writeStylesPart } from './docx/styles.js';
import { WORD_NAMESPACES, XML_DECLARATION } from './docx/word-xml.js';
import type { Writing } from './docx/writing.js';
import { type LeftOutNode, type SuggestionsMode, writtenContent } from './left-out.js';
import type { TemplateFile, TemplateSection } from './template-format.js';
import { mergeTemplateFiles } from './template-format-resolve.js';
import type { WriterValues } from './writer-values.js';
import { writeZip } from './zip.js';

export type { WordCommentEntry, WordCommentOptions, WordCommentThread } from './docx/comments.js';
export type { DocxImage, DocxImages } from './docx/pictures.js';

/** How `writeDocx` writes a document. */
export interface DocxOptions {
  /** The resolved template, whose styles, numbering, pages and regions the document takes. */
  readonly template?: TemplateFile | undefined;
  /** Whether the suggestions are written as if accepted (the default) or rejected. */
  readonly suggestions?: SuggestionsMode | undefined;
  /** The values of the variables the document names, such as `document.title`, and its assets. */
  readonly values?: WriterValues | undefined;
  /** The comment threads the document anchors, from the host's comment store, with authors' names. */
  readonly comments?: WordCommentOptions | undefined;
  /** Called with each stored node the writer leaves out because it cannot write it. */
  readonly onLeftOut?: ((node: LeftOutNode) => void) | undefined;
  /**
   * The file of a picture at an address, as the bytes of a PNG, JPEG, GIF or BMP image: asked for
   * any address but a `data:` one whose own file is one of those, so the host may also draw an
   * SVG, such as a signature's strokes, as one. A picture with none is written as its alternative
   * text, and a signature as its name alone.
   */
  readonly images?: DocxImages | undefined;
  /** The words each kind of list of contents shows, as the host gives the editor them. */
  readonly contentsLabels?: Readonly<Record<string, Partial<ContentsLabels>>> | undefined;
}

interface WrittenSection {
  readonly body: string;
  readonly scope: SectionScope;
  readonly writing: Writing;
  /** The styles its template section changes, which its paragraphs take. */
  readonly scoped: ScopedStyles;
}

/** The written parts and the document part's relationships to them. */
interface Parts {
  readonly parts: PackagePart[];
  readonly relationships: PartRelationship[];
}

// The styles of each template section that sets its own, by its name, each under its own prefix.
function sectionStyles(template: TemplateFile, file: DocumentFile) {
  const scoped = new Map<string, ScopedStyles>();
  for (const { name } of file.sections) {
    const section = (template.sections ?? []).find((each) => each.name === name);
    if (!section?.styles || scoped.has(section.name)) continue;
    const prefix = `Section${String(scoped.size + 1)}`;
    const styles = templateScopeStyles(template, section);
    scoped.set(section.name, scopeStyles(template, { name: section.name, prefix, styles }));
  }
  return (section: TemplateSection | null) =>
    (section && scoped.get(section.name)) ?? TEMPLATE_STYLES;
}

// Whether stored content holds a list of contents.
const holdsContents = (content: readonly StoredNode[]): boolean =>
  content.some((node) => node.type === 'contents' || holdsContents(node.content ?? []));

// The entries of the document's lists of contents, counted as the editor counts them; null when
// it holds none.
function wordContents(file: DocumentFile, template: TemplateFile, options: DocxOptions) {
  if (!holdsContents(file.sections.flatMap((section) => section.content))) return null;
  const labels = options.contentsLabels ?? {};
  try {
    const sections = file.sections.map((section) => ({
      ...section,
      content: writtenContent(section.content, options.suggestions ?? 'accepted'),
    }));
    const { doc } = readDocumentFile({ ...file, sections }, createDocumentSchema(), {
      unknown: 'drop',
    });
    return { catalog: catalogDocument(doc, template), labels };
  } catch {
    // A document the editor cannot read lists nothing.
    return { catalog: {}, labels };
  }
}

// The direction the document's text runs in: its own, else its template's (DOCE-FORMAT-1.7).
const directionOf = (file: DocumentFile, template: TemplateFile): 'ltr' | 'rtl' =>
  file.direction ?? template.direction ?? 'ltr';

function writeSections(file: DocumentFile, template: TemplateFile, options: DocxOptions) {
  const suggestions = options.suggestions ?? 'accepted';
  const numbering = createWordNumbering();
  const content = file.sections.flatMap((section) => section.content);
  const scopedSections = file.sections.map((section) => ({
    section,
    scope: resolveSectionScope(template, section),
  }));
  const regionContent = scopedSections.flatMap(({ scope }) => [...scope.header, ...scope.footer]);
  const contents = wordContents(file, template, options);
  const listed = Object.values(contents?.catalog ?? {}).flatMap((entries) =>
    entries.flatMap((entry) => (entry.target ? [entry.target] : [])),
  );
  const shared = {
    suggestions,
    values: options.values ?? {},
    storedValues: file.values ?? {},
    leftOut: options.onLeftOut ?? (() => undefined),
    links: [],
    footnotes: [],
    footnoteLinks: [],
    pictures: createPictures(options.images),
    media: [],
    footnoteMedia: [],
    comments: createWordComments(content, { ...options.comments, suggestions }),
    bookmarks: createBookmarks([...content, ...regionContent], listed, suggestions),
    contents,
    structural: true,
    pageRegion: false,
    direction: directionOf(file, template),
  };
  const scopedOf = sectionStyles(template, file);
  // The text after each footnote's number in its note, its section's.
  const suffixes: string[] = [];
  let counting: Counting | null = null;
  const sections = scopedSections.map(({ section, scope }): WrittenSection => {
    counting = startSectionCounting(
      counting,
      { template, section: scope.templateSection },
      numbering,
    );
    const writing: Writing = { ...shared, counting, textWidth: sectionTextWidth(scope.page) };
    const scoped = scopedOf(scope.templateSection);
    const body = applyScopedStyles(writeBlocks(section.content, writing), scoped);
    const { suffix } = resolveFootnoteSettings(template, scope.templateSection);
    while (suffixes.length < shared.footnotes.length) suffixes.push(suffix);
    return { body, scope, writing, scoped };
  });
  const footnotes = (): WrittenFootnote[] =>
    shared.footnotes.map((runs: string, index) => ({ runs, suffix: suffixes[index] ?? '' }));
  return { sections, numbering, shared, footnotes };
}

// Each section's header and footer parts, one part for each distinct content, once any has one.
function regionParts(sections: readonly WrittenSection[], parts: Parts): SectionParts[] {
  const has = sections.some(({ scope }) => scope.header.length || scope.footer.length);
  if (!has) return sections.map(() => ({}));
  const written = new Map<string, string>();
  const partOf = (kind: 'header' | 'footer', section: WrittenSection) => {
    const key = `${kind}:${section.scoped.styles[0]?.id ?? ''}:${JSON.stringify(section.scope.reserved[kind])}:${JSON.stringify(section.scope[kind])}`;
    const known = written.get(key);
    if (known) return known;
    const id = `rId${kind === 'header' ? 'Header' : 'Footer'}${String(written.size + 1)}`;
    const path = `word/${kind}${String(written.size + 1)}.xml`;
    const gap = section.scope.reserved[kind]?.gap ?? 0;
    const region = writeRegionPart({ kind, gap }, section.scope[kind], section.writing);
    const data = applyScopedStyles(region.data, section.scoped);
    parts.parts.push(
      { path, type: CONTENT_TYPES[kind], data },
      {
        path: path.replace('word/', 'word/_rels/').replace(/\.xml$/, '.xml.rels'),
        type: '',
        data: writeRelationships(partRelationships(region)),
      },
    );
    parts.relationships.push({ id, kind: RELATIONSHIP_KINDS[kind], target: path.slice(5) });
    written.set(key, id);
    return id;
  };
  return sections.map((section) => ({
    header: partOf('header', section),
    footer: partOf('footer', section),
  }));
}

// A part the document relates to, with its relationship.
function addPart(parts: Parts, part: { kind: keyof typeof CONTENT_TYPES; data: string }) {
  const target = `${part.kind}.xml`;
  parts.parts.push({ path: `word/${target}`, type: CONTENT_TYPES[part.kind], data: part.data });
  parts.relationships.push({
    id: `rId${part.kind.charAt(0).toUpperCase()}${part.kind.slice(1)}`,
    kind: RELATIONSHIP_KINDS[part.kind],
    target,
  });
}

/** A stored document as the bytes of a word processing document (`.docx`). */
export function writeDocx(file: DocumentFile, options: DocxOptions = {}): Uint8Array {
  const template = options.template
    ? mergeTemplateFiles(BASE_TEMPLATE, options.template)
    : BASE_TEMPLATE;
  const { sections, numbering, shared, footnotes } = writeSections(file, template, options);
  const direction = directionOf(file, template);
  const parts: Parts = { parts: [], relationships: [] };
  const regions = regionParts(sections, parts);
  const body = sections
    .map((section, index) => {
      const properties = sectionProperties(section.scope, { parts: regions[index], direction });
      return index < sections.length - 1
        ? endSection(section.body, properties)
        : section.body + properties;
    })
    .join('');
  const styles = writeStylesPart(template, {
    direction,
    language:
      canonicalLanguage(file.language) ?? canonicalLanguage(template.language) ?? FALLBACK_LANGUAGE,
    sectionStyles: [...new Set(sections.map((section) => section.scoped))].flatMap(
      (scoped) => scoped.styles,
    ),
  });
  addPart(parts, { kind: 'styles', data: styles });
  addPart(parts, { kind: 'numbering', data: writeNumberingPart(numbering) });
  const names = file.sections.map((section) => section.name ?? '');
  addPart(parts, { kind: 'settings', data: writeSettingsPart(template.footnotes, names) });
  const notes = writeFootnotesPart(footnotes(), resolveFootnoteSettings(template));
  addPart(parts, { kind: 'footnotes', data: notes });
  const comments = writeCommentParts(shared.comments);
  if (comments) {
    addPart(parts, { kind: 'comments', data: comments.comments });
    addPart(parts, { kind: 'commentsExtended', data: comments.extended });
  }
  const document = `${XML_DECLARATION}<w:document ${WORD_NAMESPACES}><w:body>${body}</w:body></w:document>`;
  const main = { path: 'word/document.xml', type: CONTENT_TYPES.document, data: document };
  const typed = [main, ...parts.parts].filter((part) => part.type);
  const media = [...shared.pictures.files.values()].filter((file) => file !== null);
  return writeZip(
    [
      { path: '[Content_Types].xml', data: writeContentTypes(typed, media) },
      {
        path: '_rels/.rels',
        data: writeRelationships([
          { id: 'rId1', kind: RELATIONSHIP_KINDS.document, target: 'word/document.xml' },
        ]),
      },
      main,
      ...parts.parts,
      {
        path: 'word/_rels/document.xml.rels',
        data: writeRelationships([...parts.relationships, ...partRelationships(shared)]),
      },
      {
        path: 'word/_rels/footnotes.xml.rels',
        data: writeRelationships(
          partRelationships({ links: shared.footnoteLinks, media: shared.footnoteMedia }),
        ),
      },
      ...media.map((file) => ({ path: `word/${file.path}`, data: file.bytes })),
    ].map(({ path, data }) => ({ path, data })),
  );
}
