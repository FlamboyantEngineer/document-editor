# Document Schema

The document schema defines every node and mark type a document holds and the markup each one reads and writes. Stored documents, pasted content and exports all go through it, so its markup is a compatibility contract: a type's element, attributes and parse rules change only through a change to this spec. The schema is assembled from extensions of the base component library's rich-text core, the same way as its rich-text editor, so a host adds its own types and refines built-in ones without forking the schema. It reads no DOM when it is built, so a server builds the same schema as the editor.

## DOCE-SCHEMA-1 - Assembly

### DOCE-SCHEMA-1.1 - One schema on every side

`createDocumentSchema(options)` shall build the schema from the built-in extensions (`createDocumentSchemaExtensions`) followed by the host's own, and `createDocumentKit(options)` shall return the kit with the schema, plugins and views of every extension. The node types shall sit in the order `DOCUMENT_NODE_ORDER` gives and the marks in the order `DOCUMENT_MARK_ORDER` gives, since parsers try node types in that order and marks nest in it. Building the schema shall not need a DOM, so a server reads and checks the documents the editor writes; the model is published as the `model` entry point.

Implementation: `src/model/schema/document-schema.ts`, `src/model/schema/node-order.ts`, `src/model/index.ts`
Verification: `src/model/schema/document-schema.test.ts`, `src/model/schema/document-schema-node.test.ts`

### DOCE-SCHEMA-1.2 - Host types at free ordinals

Built-in ordinals step by ten. A host extension shall place its own node and mark types at the free ordinals, and they shall take their place among the built-in types in the schema and in parsing.

Implementation: `src/model/schema/node-order.ts`, `src/model/schema/document-schema.ts`
Verification: `src/model/schema/document-schema.test.ts`

### DOCE-SCHEMA-1.3 - Host refinements

Every node type, a host's included, shall carry the element attributes (DOCE-SCHEMA-2). A host extension's `refineNode` and `refineMark` shall run after the built-in refinements, so a host adds attributes, parse rules or output of its own to a built-in type, such as an attribute of tables, and its refinement sees the element attributes.

A host's domain nodes follow one recipe. A refinement of a built-in type keeps what the host knows of its content, such as the source and snapshot a table was filled from, as attributes of its own. An inline atom that shows a value, such as one value of an enumerated set, gives its text as `leafText`, and search (DOCE-SEARCH-1.1), proofing (DOCE-PROOFING-1.1) and the catalog (DOCE-CONTENTS-1.1) read it as that text. A host type and a host attribute are stored under the names its extension gives them, so those names are the host's stored contract.

Implementation: `src/model/schema/element-attributes.ts`, `src/model/schema/document-schema.ts`, `src/engine/search.ts`, `src/engine/proofing-text.ts`
Verification: `src/model/schema/document-schema.test.ts`, `src/engine/host-domain-recipe.test.ts`

### DOCE-SCHEMA-1.4 - Host presentation

`DocumentSchemaOptions` shall hold the host's choices for the rendered output: `tooltipAttribute`, the attribute a tooltip text is written to and read from before `title` (default `title`); `mentionClass`, the class of a rendered mention (default `de-mention`); `headerPlaceholder` and `footerPlaceholder`, the text a page header or footer holds until its template sets one; `assetPreviewUrl(fileAssetId, snapshotId, { asOf })`, the address a stored asset is previewed at (default none), as of `assetsAsOf()`, the time the document shows its assets as of (default null, now); and `referenceTypes`, the host's own external reference types, whose references write their format key (DOCE-SCHEMA-4.1).

Implementation: `src/model/schema/schema-options.ts`, `src/model/schema/marks.ts`, `src/model/schema/inline-atom-nodes.ts`, `src/model/schema/reference-mark.ts`
Verification: `src/model/schema/document-schema.test.ts`, `src/model/schema/page-nodes.test.ts`, `src/model/schema/figure-nodes.test.ts`, `src/model/schema/marks.test.ts`

## DOCE-SCHEMA-2 - Element attributes

### DOCE-SCHEMA-2.1 - Identity, authorship and splits

Every node type but text shall carry `dataId` (`data-id`), `dataAuthor` (`data-au`), `dataAiSession` (`data-ai`) and `splitPartIndex` (`data-split-part-index`), read from and written to its element. Paragraphs shall also carry `paragraphLevel` and `continuationPlaceholder` (`data-continuation-placeholder`), which marks the empty paragraph a page split leaves (DOCE-PAGINATION-4.3) and is never stored; paragraphs, headings, figures, layout sections, equation blocks and linked code the suggestion attributes (`data-suggestion-split-kind`, `data-suggestion-split-id`, and the record of a suggested paragraph break before the block, `data-suggestion-break`, as JSON, with its change as `data-suggestion-break-change`, which is not read back); a table's and a code block's holder (`table_figure`, `code_figure`), no element of its own, only `splitPartIndex` and the suggestion attributes with the suggestion's writer (`dataAuthor`), cleared on a copy; and list items `orphanedListContinuation` (`data-orphaned-list-continuation`). An attribute without a value shall not be written.

Implementation: `src/model/schema/element-attributes.ts`, `src/model/schema/dom-attributes.ts`, `src/model/schema/caption-holder.ts`
Verification: `src/model/schema/element-attributes.test.ts`, `src/model/schema/document-schema-node.test.ts`, `src/engine/suggested-whole-blocks.test.ts`

### DOCE-SCHEMA-2.2 - Paragraph levels

A paragraph level shall be an integer from 1 to 6; any other value shall read as 1, and a value above 6 as 6. A level above 1 shall be written as `data-paragraph-level`.

Implementation: `src/model/schema/element-attributes.ts`
Verification: `src/model/schema/element-attributes.test.ts`

### DOCE-SCHEMA-2.3 - Identity attributes

The attributes that say which element a node is, rather than how it looks, shall be declared on each node type as identity attributes (`IdentityAttribute`: `name`, `dom`, `stored`, `scope`, `onCopy`), which `identityAttributesOf(type)` gives. The built-in ones are `dataId`, `dataAuthor`, `dataAiSession` and `splitPartIndex` on every type but text, and the suggestion split attributes on the types that carry them; a copy clears each of them. A host shall declare its own through `DocumentSchemaOptions.identityAttributes`, such as an element's review state: every type in its `scope` (every type but text when it names none) carries it, defaulting to null, reads it from and writes it to the `dom` attribute, and writes nothing when it is empty; the stored document format keeps it under `stored`, or its `name` when that is left out; a host attribute named as a built-in one shall be refused. `onCopy` says whether a pasted copy keeps the source's value (`keep`) or clears it (`clear`). `pickIdentityAttrs(type, attrs)` shall give a node's identity attributes, as a type change carries them over, and `clearIdentityAttrs(type, attrs)` its attributes with those a copy clears reset, as a new element's.

Implementation: `src/model/schema/element-attributes.ts`, `src/model/schema/schema-options.ts`, `src/model/format/document-format.ts`
Verification: `src/model/schema/element-attributes.test.ts`

## DOCE-SCHEMA-3 - Stored markup

### DOCE-SCHEMA-3.1 - Pages and footnotes

A section (`div.pm-section`) shall hold pages, each a header, content, footnote area and footer in that order. A section shall keep its name, its CSS variables, its header and footer markup and whether it is editable; a locked section shall be written as not editable. A page header or footer shall keep its template markup and hold the placeholder when it is empty, unless its section's markup is explicitly empty. A footnote marker (`sup[data-footnote-id]`) shall read before the superscript mark and pair by id with its entry in the page's footnote area; the entry shall write an empty number element before its content, and neither shall read or write a number, which the view draws (DOCE-FOOTNOTES-2.2). A manual page break shall be `hr[data-page-break="manual"]`.

Implementation: `src/model/schema/page-nodes.ts`, `src/model/schema/footnote-nodes.ts`
Verification: `src/model/schema/page-nodes.test.ts`

### DOCE-SCHEMA-3.2 - Template blocks and variables

A template block (`div[data-dynamic-template]`) shall keep its template markup, the keys it tracks and, as its own blocks (`.template-output`), what its markup rendered last (DOCE-TEMPLATES-9.1); markup without them reads as a block that holds none. A template variable (`span[data-template-variable]`) shall hold its value as plain text without marks and keep its key.

Implementation: `src/model/schema/template-nodes.ts`
Verification: `src/model/schema/page-nodes.test.ts`

### DOCE-SCHEMA-3.3 - Figures and images

A figure shall keep its type (`image` or `diagram`), whether its caption shows, size and alignment, and hold its caption (`figure_caption`, a `figcaption` holding the caption's text) after its image, which is not editable, in a caption slot (`doc-figure-caption-slot`); it shall write the size and alignment on a frame that holds its image (`doc-figure-image`) so the caption spans the content width, the frame narrowed to its place when wider and scaled whole, its height in its proportions, and that size held whether or not the image loads, the image filling the frame. A figure read from markup takes its caption from its slot, or else from its own `figcaption`. A width or height shall read from markup, and be written, only when it is a positive number (DOCE-SCHEMA-3.14), so no other text reaches the image's style. An uploaded or pasted figure shall store its asset and snapshot ids and no address: the address it was written with is only a preview, and the host's `assetPreviewUrl` gives the one it shows. A diagram without a stored rendering shall show a placeholder image. An inline image shall keep its address, text and tooltip. An inline image shall be written with its width and height. An image a template places from its own files (`templateFile:<file>:<snapshot>` or the template image attributes) shall render in a wrapper that stands across its line and aligns it, at its stored size, narrowed to the line when wider and scaled whole (DOCE-PAGINATION-14.5). It shall be stored by its asset and snapshot and never by an address, and render at the address the host's `assetPreviewUrl(file, snapshot, { asOf })` gives, where `asOf` is the time the host shows the document's assets as of (`assetsAsOf`, null for now); without an address its wrapper shall carry `data-image-missing="true"` so the host can style an image that was not found. `listTemplateImageRefs(template)` shall list the assets a template's content shows (its own and its sections' headers, footers, content and placeholders), each once, and `listTemplateImageErrors(template)` shall name every image there stored by an address or without an asset.

Implementation: `src/model/schema/figure-nodes.ts`, `src/model/schema/image-node.ts`, `src/model/schema/object-layout.ts`, `src/model/schema/schema-options.ts`, `src/model/templates/template-content.ts`
Verification: `src/model/schema/figure-nodes.test.ts`, `src/model/schema/image-node.test.ts`

### DOCE-SCHEMA-3.4 - Code and math

A code block shall keep its language (default `plaintext`), whether its caption shows, whether it continues a block pagination split, and the number of its first line. A typed code block shall sit after its caption in a `code_figure`, as a table sits in its `table_figure`: the caption is content, with the inline content and marks a table's caption holds, always present and empty when the block has none, and a code block outside its holder is not valid document content. A linked code block shall keep its address, language, code and first line, and take its caption from the address's file name. Inline and display math shall hold their LaTeX as text without marks and write it as the content attribute too.

Both code types shall have a `codeGutterDigits` attribute, null by default. Pagination uses it on split fragments alone (DOCE-PAGINATION-3.3). The attribute is absent from stored and clipboard markup.

Implementation: `src/model/schema/code-nodes.ts`, `src/model/schema/math-nodes.ts`, `src/model/schema/caption-text.ts`
Verification: `src/model/schema/code-nodes.test.ts`

### DOCE-SCHEMA-3.5 - Tables

A table shall read its header, body and footer rows, or rows placed directly in it, as one body. It shall keep its border class (`table-border-1px`, a one pixel grid, `table-border-none`, no lines, or `table-border-horizontal`, lines between rows and above and below the table only; the template's lines without one), alignment and whether its caption shows. A table shall sit after its caption in the node holding both (`table_figure`, `div.doc-table-figure`), which the stored format does not keep and which has no attributes of its own but the part of a split table it is: its caption (`table_caption`) writes its caption line (`doc-caption-line`, with `data-caption-kind="table"`), its content and an empty continued suffix the stylesheet fills on a later part of a split table, whose caption is empty and not editable, showing the caption's text (`data-continued-text`). A table read from markup alone, such as a pasted HTML table, takes its caption from its `caption` element or its caption text attribute (`data-caption-text`), else an empty one; every table shall write a column group of its first row's columns: an aligned table sizes each column, and an unaligned one sizes the columns that have a width and takes their total width once every column has one. Tables with a preferred width for every column shall expose `data-table-columns="fixed"` when they do not explicitly fit to the page width. Their column group shall publish each column’s proportion (`--doc-table-column-proportion`) so Pretext can fit the widths to the table’s available space. A cell shall keep its span, column widths, alignment, row height and colours, with colours stripped of characters that would end a style. A cell's text colour is written as its `color` and `data-text-color`; the reference stylesheet colours the cell's paragraphs with it, over the template's paragraph colour, except a paragraph with a custom style, which keeps its style's. A cell shall span 1 to 1000 rows or columns: a span read from markup is brought within them, and one a stored or synced cell holds outside them, or that is not a whole number, is refused when the document is checked (the attribute's `validate`), since a table takes an entry for each row and column a cell spans. A cell's alignment is written into its style, so it shall read and write only as `left`, `center`, `right` or `justify` across and `top`, `middle` or `bottom` down: any other value reads and writes as the default, `left` and `middle`. A new cell, row or column shall start with an empty paragraph.

Implementation: `src/model/schema/table-nodes.ts`, `src/model/schema/object-layout.ts`, `labs/reference/document.css`
Verification: `src/model/schema/table-nodes.test.ts`, `e2e/regression.spec.ts`

### DOCE-SCHEMA-3.6 - Layouts and tables of contents

A layout section shall sit only at the top level, outside the block group, and hold columns of block content; it shall keep its preset, a well-formed preset it does not know included, and read a malformed one as the default. A new column shall start with an empty paragraph. A table of contents shall keep its kind, deepest level, reference filter, entry range and whether it shows its title.

Implementation: `src/model/schema/block-layout-nodes.ts`, `src/model/schema/layout-presets.ts`
Verification: `src/model/schema/block-layout-nodes.test.ts`

### DOCE-SCHEMA-3.7 - Mentions, glossary references and signatures

A mention shall render `@` and its label, or its id when it has no label, with the mention attributes `getMentionPresentation` gives. A glossary reference shall render its entry in full (`expansion (abbreviation)`) or short, as a link to the entry with the entry as its tooltip. A signature shall keep who signed, their name and the signed revision, and inline its vector only once signed; a vector that is not canonical shall read as none. A signature shall not be draggable.

Implementation: `src/model/schema/inline-atom-nodes.ts`, `src/model/glossary.ts`, `src/model/signature-vector.ts`
Verification: `src/model/schema/inline-atom-nodes.test.ts`

### DOCE-SCHEMA-3.8 - Marks

Links shall keep whether they open elsewhere and who wrote them; links and inline code shall keep their id and author. A link shall hold a web (`http`, `https`), mail (`mailto`) or telephone (`tel`) address, a fragment or a relative address (`safeHref`, control characters removed first): an anchor with any other address, such as one that could run script, shall read as its text alone, and a link that holds one shall be written without its address. The contributor mark (`span[data-au]`) shall record who wrote a span. Strike, underline, superscript and subscript shall read from their tags, and strike and underline from text decoration too. A `del` or `ins` with an id or comment id shall read as a suggested deletion or insertion, keeping its id, its author (`data-au`) and its comment thread, and any other `del` as strike; a `mark` with a comment id shall read as a comment highlight, which does not extend as one types. A reference shall keep its type, target, the citation data it recorded and whether it is broken, and write its format key (DOCE-SCHEMA-4.1) for templates to style.

Implementation: `src/model/schema/marks.ts`, `src/model/schema/dom-attributes.ts`, `src/model/schema/reference-mark.ts`
Verification: `src/model/schema/marks.test.ts`

### DOCE-SCHEMA-3.9 - Script blocks

A script block (`section[data-block-type="scripted-content"]`) shall keep its script (`data-script`), its refresh policy, `manual` or `open` (`data-refresh-policy`), which is kept but runs nothing (DOCE-OBJECTS-4.2), and when its output was produced (`data-rendered-at`), where its output came from (`provenance`, a `ScriptProvenance`: what ran it, the script's revision and its inputs' key, as JSON in `data-provenance`), and the signatures its output carries (`signatures`, `ScriptSignature`s of who signed, their name and the signed revision, as JSON in `data-signatures`), reading none from markup that is not of that shape, and hold the blocks its script produced last in its output (`.script-output`). It is stored as a `script` node, with `source`, `refresh`, `renderedAt`, `provenance` and `signatures`. A provenance and a signature may carry the host's own fields beside the library's, such as a run's id, the hashes and revisions of what ran, or a signer's role and the evidence of their decision; they are kept as given, through storing, reading, printing and export. The library keeps them; the host checks them.

Implementation: `src/model/schema/script-nodes.ts`, `src/model/format/document-format.ts`
Verification: `src/model/schema/script-nodes.test.ts`

### DOCE-SCHEMA-3.10 - Unnumbered headings

A heading shall keep whether it is numbered (`numbered`, true by default; `data-numbered="false"` when not), stored as `numbered: false` on a `heading` node and left out when numbered. An unnumbered heading stays a structural heading where its place makes it one: the outline and the contents list it, with no number, and a reference to it shows its text. It takes no number and moves no counter: the catalog gives it an empty number and counts neither it nor the headings and objects it would restart, and the reference stylesheet neither increments nor sets a counter on it, nor prints its number. Paragraph numbering still starts again under it, as under any heading.

Implementation: `src/model/schema/core-nodes.ts`, `src/model/format/document-format.ts`, `src/model/contents/document-catalog.ts`, `labs/reference/document.css`
Verification: `test/unnumbered-headings.test.ts`

### DOCE-SCHEMA-3.11 - Sections read from markup

A section's markup shall be read region by region, each by its class: a page's `pm-page-header`, `pm-page-content`, `pm-page-footnotes` and `pm-page-footer` children shall become its regions, with the attributes each region's own rule reads, and a region the markup leaves out shall be empty, so a page without a header never reads its content into the header. A section that holds its blocks directly, with no `pm-page` children, shall read as one page whose content they are, a `pm-page-footnotes` child among them as its footnote area, so the blocks stay inside the section.

Implementation: `src/model/schema/page-nodes.ts`
Verification: `src/model/schema/page-nodes.test.ts`

### DOCE-SCHEMA-3.12 - Checklist items

A list item shall carry `checked`, `null` for a plain item and `true` or `false` for a checklist item, ticked or clear, stored as `checked` only when it is set. A checklist item shall render `data-checked`, a box (`de-task-box`) that is not editable and holds no text, and its blocks in `de-task-content`; it shall read from `data-checked`, or from a checkbox an item of pasted markup leads with. The box shall be a checkbox to assistive technology (`role="checkbox"`, `aria-checked` `true` or `false` as the item is ticked), named by the schema option `checklistBoxLabel` (`Done` by default), so a reader hears the item's state before its text. A plain item shall render as before.

Implementation: `src/model/schema/core-nodes.ts`, `src/model/schema/schema-options.ts`, `src/model/format/document-format.ts`
Verification: `src/engine/checklists.test.ts`, `e2e/editing.spec.ts`

### DOCE-SCHEMA-3.13 - The size an inline SVG figure states

`svgIntrinsicSize(src)` shall read the size an inline SVG address (`data:image/svg+xml`, URL-encoded or base64) states: the width and height its root states, in pixels, or, for a missing side, by its view box's ratio, or the view box itself; null when it states none. It is how an SVG file's natural size is read (DOCE-SCHEMA-3.14).

Implementation: `src/model/schema/svg-size.ts`
Verification: `src/model/schema/svg-size.test.ts`

### DOCE-SCHEMA-3.14 - An image's natural size from its file

`imageSizeOf(bytes)` shall read an image file's natural size in pixels from its own bytes, without decoding it and with no DOM, so the editor, the importers and a server find the same size for the same file: a PNG's header, a JPEG's frame turned as its EXIF orientation turns it (orientations 5 to 8 swap its sides, as browsers draw it), a GIF's screen, a WebP's canvas (lossy, lossless or extended), a BMP's header (a bottom-up bitmap's height taken positive), and an SVG's stated size (DOCE-SCHEMA-3.13). It shall give null for another format, a damaged file, or an SVG that states no size. `dataImageSize(src)` shall give the size of the image a data address holds, base64 or URL-encoded, from its bytes, and null for another address. A size another source gives, such as a host's, shall be taken in whole pixels, each side rounded, and refused when a side is under one pixel once rounded or is not a number (`wholeSize`).

Every image and figure shall hold its width and height in pixels, positive numbers: a figure's `width` and `height`, and an inline or template image's `templateImageWidth` and `templateImageHeight`, stored as `width` and `height`. These attributes have no default, so neither node can be made without them. Markup without a positive size, a figure's own (`data-figure-width`, `data-figure-height`) or else its image's `width` and `height`, an inline image's `width` and `height` or a template image's own attributes, reads as no image, so a paste from another application keeps only the text around an image it cannot size. A stored document's reader reports an image or figure without its size as a problem and reads past it as it reads past any node it cannot read (DOCE-FORMAT-1.5).

Implementation: `src/model/schema/image-size.ts`, `src/model/schema/figure-nodes.ts`, `src/model/schema/image-node.ts`, `src/model/schema/dom-attributes.ts`, `src/model/format/document-format-nodes.ts`
Verification: `src/model/schema/image-size.test.ts`, `src/model/schema/figure-nodes.test.ts`, `src/model/schema/image-node.test.ts`, `src/model/format/document-format-convert.test.ts`, `src/model/format/template-format.test.ts`

## DOCE-SCHEMA-4 - References

### DOCE-SCHEMA-4.1 - Format keys

The format keys shall be `internal-<kind>` for each target kind (`heading`, `figure`, `table`, `codeblock`, `equation`), and for `external-document` and each host reference type, the type alone and `<type>-<kind>` for each kind. A saved reference's key shall be its type refined by its recorded target's kind, or its type alone when the refined key is not a format key, and none when neither is.

Implementation: `src/model/reference-format.ts`
Verification: `src/model/reference-format.test.ts`, `src/model/schema/marks.test.ts`

### DOCE-SCHEMA-4.2 - Recorded citation data

`readReferenceBaseline` shall read the citation data a reference recorded, from an object or JSON text, and `getReferenceBaseline` shall read it from a reference mark's attributes (none when the attribute is neither), and return none for anything that is not version 1 with its text fields and, when present, a complete target. Optional revision identifiers and the bibliography label shall be text when present. A recorded revision without a major part shall read as none.

Implementation: `src/model/reference-format.ts`
Verification: `src/model/reference-format.test.ts`

### DOCE-SCHEMA-4.3 - Formatted references

`formatReference` shall fill the template's format for the reference's key with `ref.numbering`, `ref.title`, `ref.revision`, `doc.numbering` and `doc.title`, showing the revision only when asked, and return text, never markup. A missing, empty or invalid format shall give the fallback, by default the citation's default label. `findReferenceFormatError` shall reject a format longer than 2,000 characters or using another token.

Implementation: `src/model/reference-format.ts`
Verification: `src/model/reference-format.test.ts`

## DOCE-SCHEMA-5 - Mark order

### DOCE-SCHEMA-5.1 - Canonical order of overlapping marks

Marks of a type that does not exclude itself (`isSelfOverlapping`: comment highlights, suggested insertions and suggested deletions) may sit on one run several times, and ProseMirror keeps them in the order they were added. They shall have one canonical order instead, so two people who add the same marks in another order hold equal documents (`doc.eq`): a run's marks are sorted by type rank, and marks of one such type by `dataId`, then `commentId`, then their other attributes (`compareMarks`). `orderMarks` shall put a mark set in that order, returning the same array when it already is; `orderDocumentMarks` shall put every run of a document in that order and join the runs that then match, returning the same node when nothing changed and rebuilding changed fragments in work proportional to their child count; `addMarkInOrder(tr, from, to, mark)` shall add a mark so the runs it covers stay in that order, and add a mark of any other type as `addMark` does. Every engine command that adds such a mark adds it with `addMarkInOrder`, and a collaboration binding builds mark sets with `orderMarks` rather than normalizing documents.

Implementation: `src/model/schema/mark-order.ts`
Verification: `src/model/schema/mark-order.test.ts`

## DOCE-SCHEMA-6 - Document structure

### DOCE-SCHEMA-6.1 - Sections

`listDocumentSections(doc)` shall list a document's sections in order, each with its node, where it starts, its index from 0 and its template section's name. `isStructureNode` shall tell the nodes around the content (sections, pages and regions) from content, and `getRegionKind` shall name a region: `header`, `content`, `footnotes` or `footer`. Code outside the pagination shall read sections and regions through these functions, never by walking pages, so it reads a paged document and the canonical whole document alike.

Implementation: `src/model/schema/document-structure.ts`
Verification: `src/model/schema/document-structure.test.ts`

### DOCE-SCHEMA-6.2 - Regions

`listSectionRegions(section, kinds)` and `listDocumentRegions(doc, kinds)` shall list the regions of a section or of the document in order, of the kinds given or of every kind, each with its node, where it starts and its section: the regions of every page in a paged document, and each section's regions once in the canonical document.

Implementation: `src/model/schema/document-structure.ts`
Verification: `src/model/schema/document-structure.test.ts`

### DOCE-SCHEMA-6.3 - The region at a position

`findRegionAt($pos)` shall give the region holding a position, with its kind, node, start, depth and section, `findSectionAt($pos)` the section holding it, and `findRegionBeside($pos, kind)` the region of a kind on the same page of a paged document or in the same section of the canonical one; each shall give null outside one.

Implementation: `src/model/schema/document-structure.ts`
Verification: `src/model/schema/document-structure.test.ts`
